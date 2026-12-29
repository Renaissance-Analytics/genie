// Loaded into a real genie-host by test/host-error-from-host-1362.test.tsx: each line on its stdin raises one error nothing catches.
process.stdin.setEncoding('utf8');
let text = '';
process.stdin.on('data', (part) => {
    text += part;
    for (let end = text.indexOf('\n'); end >= 0; end = text.indexOf('\n')) {
        const asked = JSON.parse(text.slice(0, end));
        text = text.slice(end + 1);
        for (let n = 0; n < asked.times; n++) {
            if (asked.how === 'reject') void Promise.reject(new Error(asked.message));
            else setTimeout(() => { throw new Error(asked.message); }, 0);
        }
    }
});
process.stdin.unref?.();
