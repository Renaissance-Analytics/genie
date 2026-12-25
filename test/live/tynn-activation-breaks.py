"""VM-only causal controls. Mutate one owned VM copy, require an assertion failure, restore exact bytes."""
import hashlib
import os
from pathlib import Path
import subprocess

if os.environ.get('GENIE_TEST_VM') != '1':
    raise SystemExit('Run in a test VM, as one of the coordinator\'s jobs.')

controls = [
    # Since Tynn #961 (2g-3c) main prepares no session: genie-host's engine hands each one the host-prepared servers.
    ('host connection', 'src/main/session-engine-server.ts',
     'return [...own, ...(held?.servers ?? [])];', 'return own;',
     'test/host-prepares-agents.test.ts', 'minted by the host, held in the keychain', 'AssertionError'),
    ('legacy cleanup', 'src/main/workspace-config-sync.ts',
     'await reconcileLegacyTynnConfig({ workspacePath, fs: own });', 'void workspacePath;',
     'test/tynn-activation.test.ts', 'config sync takes out Genie', 'the marked block is Genie'),
    # Since Tynn #1016 a start and a mount name the agent to the vault in this one place.
    ('agent identity isolation', 'src/main/agent-tynn-prep.ts',
     'workspacePath: held.path, agent: held.agent, tynn,', "workspacePath: held.path, agent: { ...held.agent, id: 'agent_shared' }, tynn,",
     'test/tynn-activation.test.ts', 'uses distinct keys', 'expected true to be false'),
    ('inherited denial', 'src/main/session-host.ts',
     "...(supplied.some((server) => server.name === 'tynn') ? [] : ['tynn'])])]", '...[]])]',
     'test/tynn-inherited-policy.test.ts', 'disables inherited Tynn', 'disabledMcpServers'),
    ('cancelled lookup', 'src/main/tynn-agent-identities.ts',
     "            if (!committed && input.signal?.aborted) throw new ProvisionFailure('refused', 'Tynn agent credential preparation was cancelled.');",
     "            if (false) throw new ProvisionFailure('refused', 'Tynn agent credential preparation was cancelled.');",
     'test/tynn-activation.test.ts', 'does not register or mint after Stop', 'cancelled lookup must not register an identity'),
    ('safe failure mapping', 'src/main/mcp-preparation-error.ts', 'MESSAGES[error.code]', 'error.message',
     'test/mcp-preparation-error.test.ts', 'fixed words', 'expected false to be true'),
]
Path('.patch').mkdir(exist_ok=True)
for index, (label, filename, before, after, testfile, pattern, expected) in enumerate(controls, 1):
    path = Path(filename)
    original = path.read_bytes()
    source = original.decode('utf-8')
    if source.count(before) != 1:
        raise SystemExit(f'Control source is not unique: {label}')
    try:
        path.write_text(source.replace(before, after), encoding='utf-8', newline='\n')
        result = subprocess.run(['npx', 'vitest', 'run', testfile, '--testNamePattern=' + pattern], text=True, capture_output=True, timeout=120)
        output = result.stdout + result.stderr
        Path(f'.patch/activation-control-{index}.log').write_text(output, encoding='utf-8')
        if result.returncode == 0 or 'AssertionError' not in output or expected not in output:
            for line in output.splitlines():
                if 'AssertionError:' in line or line.lstrip().startswith('FAIL '):
                    print(line, flush=True)
            raise SystemExit(f'Control did not fail for its intended reason: {label}; inspect .patch/activation-control-{index}.log')
    finally:
        path.write_bytes(original)
    if hashlib.sha256(path.read_bytes()).digest() != hashlib.sha256(original).digest():
        raise SystemExit(f'Control source was not restored: {label}')
    print(f'RED confirmed and exact source restored: {label}', flush=True)
print('PASS six causal activation controls, all sources restored.', flush=True)
