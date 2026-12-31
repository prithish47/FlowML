const express = require('express');
const multer = require('multer');
const { randomUUID } = require('crypto');
const auth = require('../middleware/auth');
const { prepareUploads } = require('./privateFiles');

const router = express.Router();
const storage = multer.diskStorage({
    destination: (req, file, callback) => prepareUploads(req.user.userId)
        .then(directory => callback(null, directory), callback),
    filename: (req, file, callback) => callback(null, randomUUID())
});

const upload = multer({
    storage,
    limits: { fileSize: 5 * 1024 * 1024 },  // 5MB
    fileFilter: (req, file, cb) => {
        if (file.mimetype === 'text/csv' || file.originalname.endsWith('.csv')) {
            cb(null, true);
        } else {
            cb(new Error('Only CSV files are allowed'), false);
        }
    }
});

// POST /api/upload – Upload CSV file
router.post('/', auth, upload.single('file'), (req, res) => {
    if (!req.file) {
        return res.status(400).json({ error: 'No file uploaded.' });
    }

    res.json({
        fileId: req.file.filename,
        fileName: req.file.originalname,
        sizeMB: (req.file.size / (1024 * 1024)).toFixed(2)
    });
});

// Error handler for multer
router.use((err, req, res, next) => {
    if (err instanceof multer.MulterError) {
        if (err.code === 'LIMIT_FILE_SIZE') {
            return res.status(400).json({ error: 'File too large. Max 5MB allowed on Free plan.' });
        }
        return res.status(400).json({ error: err.message });
    }
    if (err) {
        return res.status(400).json({ error: err.message });
    }
    next();
});

module.exports = router;
