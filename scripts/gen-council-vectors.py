"""Writes src/core/council/vectors/signed.json: the council core's signed records (Tynn #863).

An INDEPENDENT implementation on purpose: Python's json for the canonical form and the openssl command line for
Ed25519, none of Genie's code, so the TypeScript core is held to bytes it did not make. Run it on Linux with openssl 3:

    python3 scripts/gen-council-vectors.py [out-file]

NO KEY HERE IS A SECRET. A test key's 32-byte seed is sha256 of a label anyone can read in the file, so no private key is
stored anywhere, and Ed25519 being deterministic the output is the same every time.
"""
import base64, copy, hashlib, json, os, subprocess, sys, tempfile

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'src', 'core', 'council')
records = json.load(open(os.path.join(ROOT, 'vectors', 'records.json'), encoding='utf-8'))['bases']


def canonical(v):
    if isinstance(v, dict):
        return '{' + ','.join(canonical(k) + ':' + canonical(v[k]) for k in sorted(v, key=lambda k: k.encode())) + '}'
    if isinstance(v, list):
        return '[' + ','.join(map(canonical, v)) + ']'
    assert not isinstance(v, float)
    return json.dumps(v, ensure_ascii=False)


def sha(b):
    return hashlib.sha256(b).hexdigest()


def openssl(*args, data):
    with tempfile.TemporaryDirectory() as d:
        paths = {}
        for name, b in data.items():
            paths[name] = os.path.join(d, name)
            with open(paths[name], 'wb') as f:
                f.write(b)
        return subprocess.run(['openssl', *[paths.get(a, a) for a in args]], check=True, capture_output=True).stdout


class Key:
    def __init__(self, label):
        self.label = label
        # The fixed PKCS#8 prefix of an Ed25519 private key; the seed follows.
        self.der = bytes.fromhex('302e020100300506032b657004220420') + hashlib.sha256(label.encode()).digest()
        self.public = openssl('pkey', '-inform', 'DER', '-in', 'KEY', '-pubout', '-outform', 'DER', data={'KEY': self.der})[-32:]
        self.id = sha(self.public)[:16]

    def sign(self, record, field='signature'):
        r = {k: v for k, v in record.items() if k != field}
        r['key_id'] = self.id
        sig = openssl('pkeyutl', '-sign', '-rawin', '-inkey', 'KEY', '-keyform', 'DER', '-in', 'MSG', data={'KEY': self.der, 'MSG': canonical(r).encode()})
        return {**r, field: base64.b64encode(sig).decode()}


council, member, other = (Key(f'genie council test key: {n}, not a secret') for n in ('council', 'member', 'stranger'))
digest = lambda r: 'sha256:' + sha(canonical({k: v for k, v in r.items() if k != ('ballot_sig' if r['schema'] == 'council/signed-ballot.v1' else 'signature')}).encode())

approach = 'Use one button.\n\n\u201cPrimary\u201d everywhere \u2014 \U0001F600'
approach_digest = 'sha256:' + sha(approach.encode())
charter = council.sign({**records['charter'], 'council': {**records['charter']['council'], 'name': 'UI kit \u65e5\u672c'}})
workflow = council.sign(records['workflow'])
cost = {'needs': 'vote', 'asks': 'users', 'others': 'nothing', 'delivery': 'at_once', 'closes': 'deadline', 'tells': 'each_vote'}
workflow2 = council.sign({**records['workflow'], 'schema': 'council/workflow.v2', **cost})
ballot = member.sign({**records['signed-ballot'], 'ballot': {
    **records['ballot'], 'digest': approach_digest, 'verdict': 'object', 'alternative': None, 'reason': 'Too wide \u2028 on a phone',
    'impacts': [{'target': 'app', 'paths': ['src/a.ts'], 'severity': 'minor', 'note': '"quoted" \\ and / and \u0001'}]}}, 'ballot_sig')
base = copy.deepcopy(records['ruling'])
base['council']['charter_digest'] = digest(charter)
base['workflow']['digest'] = digest(workflow)
base['rounds'][0]['digest'] = approach_digest
base['rounds'][0]['outcomes'] = {**base['rounds'][0]['outcomes'], 'approve': 0, 'object': 1}
base['rounds'][0]['weighing']['approve_weight'] = 0
base['flags'] = {**base['flags'], 'approved_with_notes': True}
base['voters'] = [{'ballot_id': 1, 'member': 'agent-1', 'coa': 'local', 'verdict': 'object', 'ballot_sig': ballot['ballot_sig']}]
base['kind_data'] = {'\U0001F600': 2, '\uff5e': 1, 'empty': {}, 'none': []}
ruling = council.sign(base)
hashes = council.sign({**base, 'voters': [{'ballot_id': 1, 'ballot_hash': 'sha256:' + sha(canonical(ballot).encode()), 'ballot_sig': ballot['ballot_sig']}]})
later = council.sign({**base, 'later_field': 'signed, and not understood'})


def case(name, kind, record):
    field = 'ballot_sig' if kind == 'signed-ballot' else 'signature'
    return {'name': name, 'kind': kind, 'record': record, 'digest': digest(record), 'signed_bytes_sha256': sha(canonical({k: v for k, v in record.items() if k != field}).encode())}


def last_bits(sig):
    """The same 64 bytes for a lenient decoder: the last character's four unused bits changed."""
    a = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
    return sig[:85] + a[a.index(sig[85]) ^ 1] + '=='


def edit(r, f):
    r = copy.deepcopy(r)
    f(r)
    return r


rejects = [
    ('a changed state', 'ruling', edit(ruling, lambda r: r.update(state='revoked', decided_by='owner:person-1')), 'bad_signature'),
    ('a changed count', 'ruling', edit(ruling, lambda r: r['rounds'][0]['outcomes'].update(approve=9)), 'bad_signature'),
    ('a vote turned round', 'ruling', edit(ruling, lambda r: r['voters'][0].update(verdict='approve')), 'bad_signature'),
    ('a field added after signing', 'ruling', edit(ruling, lambda r: r.update(later_field=1)), 'bad_signature'),
    ('an unknown field changed after signing: it is ignored, but it is signed', 'ruling', edit(later, lambda r: r.update(later_field='other')), 'bad_signature'),
    ('an unknown field removed after signing', 'ruling', edit(later, lambda r: r.pop('later_field')), 'bad_signature'),
    ('a changed vote', 'signed-ballot', edit(ballot, lambda r: r['ballot'].update(verdict='approve')), 'bad_signature'),
    ('a ballot given to another member', 'signed-ballot', edit(ballot, lambda r: r.update(member='agent-2')), 'bad_signature'),
    ('a ballot moved to another council', 'signed-ballot', edit(ballot, lambda r: r.update(council='cnc_2')), 'bad_signature'),
    ('a ballot with a later sequence number', 'signed-ballot', edit(ballot, lambda r: r.update(ballot_seq=2)), 'bad_signature'),
    ('a loosened charter', 'charter', edit(charter, lambda r: r['owner_step_up'].update(override='not_required')), 'bad_signature'),
    ('a loosened quorum', 'workflow', edit(workflow, lambda r: r.update(quorum={'count': 1})), 'bad_signature'),
    ('another rule on who must vote', 'workflow', edit(workflow2, lambda r: r.update(asks='subject')), 'bad_signature'),
    ('a second version passed off as a first', 'workflow', edit(workflow2, lambda r: r.update(schema='council/workflow.v1')), 'invalid'),
    ('a key nobody trusts', 'ruling', other.sign(base), 'unknown_key'),
    ('an untrusted signature under a trusted key id', 'ruling', edit(other.sign(base), lambda r: r.update(key_id=council.id)), 'bad_signature'),
    ('a signature whose unused last bits are set', 'ruling', edit(ruling, lambda r: r.update(signature=last_bits(r['signature']))), 'bad_signature'),
    ('a signature that is not 64 bytes', 'ruling', edit(ruling, lambda r: r.update(signature=r['signature'][:84])), 'invalid'),
    ('no signature', 'ruling', edit(ruling, lambda r: r.pop('signature')), 'invalid'),
    ('a signed charter shown as a ruling', 'ruling', charter, 'invalid'),
    ('a float where a whole number was signed', 'ruling', edit(ruling, lambda r: r['kind_data'].update(none=0.5)), 'invalid'),
]
out = {
    'about': [
        'Signed records (council core, Tynn #863). Made by scripts/gen-council-vectors.py: Python and the openssl command line, not Genie\'s code.',
        'No key here is a secret: a key\'s 32-byte Ed25519 seed is sha256 of its label. `trusted` lists the keys a reader trusts here.',
        'valid: each record verifies, its `digest` is the record\'s digest (sha256 of the canonical form of everything but the signature, key_id included), and signing it again with the key its key_id names gives the same signature.',
        'BYTE FLIPS: in the canonical UTF-8 bytes of each valid record, flip the lowest bit of any one byte; what comes out must never verify (it is not UTF-8, not JSON, not a valid record, or its signature fails).',
        'rejects: verifying gives `reason`: invalid (not a well-formed record of that kind), unknown_key or bad_signature.',
    ],
    'keys': [{'label': k.label, 'public_key': base64.b64encode(k.public).decode(), 'key_id': k.id} for k in (council, member, other)],
    'trusted': [council.id, member.id],
    'approach': {'text': approach, 'digest': approach_digest},
    'valid': [
        case('a charter', 'charter', charter), case('a workflow', 'workflow', workflow), case('a workflow of the second version', 'workflow', workflow2), case('a ballot in its envelope', 'signed-ballot', ballot),
        case('a ruling', 'ruling', ruling), case('a ruling with ballot hashes only', 'ruling', hashes), case('a ruling with a field this version does not know', 'ruling', later),
    ],
    'rejects': [{'name': n, 'kind': k, 'record': r, 'reason': w} for n, k, r, w in rejects],
}
target = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, 'vectors', 'signed.json')
with open(target, 'w', encoding='utf-8', newline='\n') as f:
    f.write(json.dumps(out, indent=2) + '\n')
print(f"{len(out['valid'])} valid, {len(rejects)} rejects -> {target}")
