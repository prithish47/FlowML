const path = require('path');
const fs = require('fs/promises');

const root = path.join(__dirname, '..', 'uploads', 'private');
const fileIdPattern = /^[a-f0-9-]{36}$/;
const ownerPattern = /^[a-f0-9]{24}$/;
const maxAge = 7 * 24 * 60 * 60 * 1000;

function ownerDirectory(owner) {
    if (typeof owner !== 'string' || !ownerPattern.test(owner)) {
        throw new Error('Invalid file owner');
    }
    return path.join(root, owner);
}

async function prepareUploads(owner) {
    const directory = ownerDirectory(owner);
    await fs.mkdir(directory, { recursive: true, mode: 0o700 });
    const entries = await fs.readdir(directory, { withFileTypes: true });
    await Promise.all(entries.filter(entry => entry.isFile() && fileIdPattern.test(entry.name)).map(async entry => {
        const file = path.join(directory, entry.name);
        try {
            if (Date.now() - (await fs.stat(file)).mtimeMs > maxAge) await fs.unlink(file);
        } catch (error) {
            if (error.code !== 'ENOENT') throw error;
        }
    }));
    return directory;
}

async function resolveUpload(owner, id) {
    if (typeof id !== 'string' || !fileIdPattern.test(id)) return null;
    const file = path.join(ownerDirectory(owner), id);
    try {
        const stat = await fs.lstat(file);
        return stat.isFile() && Date.now() - stat.mtimeMs <= maxAge ? file : null;
    } catch (error) {
        if (error.code === 'ENOENT') return null;
        throw error;
    }
}

module.exports = { prepareUploads, resolveUpload, ownerPattern };
