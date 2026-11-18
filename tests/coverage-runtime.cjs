/* Give jsdom-evaluated runtime modules stable names for V8 coverage. */
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const read = fs.readFileSync;
fs.readFileSync = function (file, options) {
    const result = read.apply(this, arguments);
    if (typeof file !== 'string' || typeof result !== 'string') return result;
    const relative = path.relative(ROOT, path.resolve(file));
    if (/^(js|services|player|views)\//.test(relative) && relative.endsWith('.js')) {
        return result + '\n//# sourceURL=' + path.resolve(file) + '\n';
    }
    return result;
};
