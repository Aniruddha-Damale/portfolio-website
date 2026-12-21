const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { v4: uuidv4 } = require('uuid');
const db = require('../database');

const MIME_BY_EXT = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.pdf': 'application/pdf'
};

const getMimeType = (file) => {
  if (file.mimetype && file.mimetype !== 'application/octet-stream') {
    return file.mimetype;
  }
  const ext = path.extname(file.originalname || '').toLowerCase();
  return MIME_BY_EXT[ext] || 'application/octet-stream';
};

/**
 * Storage factory:
 * - When PostgreSQL is active (DATABASE_URL set), use memoryStorage so we can persist
 *   the file bytes in the `uploaded_files` database table (survives Render restarts).
 * - In local SQLite mode, write files to disk under public/uploads/<subfolder>.
 */
const createStorage = (subfolder) => {
  if (process.env.DATABASE_URL && process.env.DATABASE_URL.trim()) {
    return multer.memoryStorage();
  }

  return multer.diskStorage({
    destination: (req, file, cb) => {
      const uploadDir = path.join(__dirname, '../../public/uploads', subfolder);
      if (!fs.existsSync(uploadDir)) {
        fs.mkdirSync(uploadDir, { recursive: true });
      }
      cb(null, uploadDir);
    },
    filename: (req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase();
      cb(null, `${uuidv4()}${ext}`);
    }
  });
};

/**
 * Persist an uploaded file and return its public URL path (e.g. /uploads/profile/<uuid>.png).
 */
const persistUploadedFile = async (subfolder, file) => {
  if (!file) return null;

  if (db.isPostgres || file.buffer) {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const filename = `${uuidv4()}${ext}`;
    const publicPath = `/uploads/${subfolder}/${filename}`;
    await db.saveUploadedFile(publicPath, getMimeType(file), file.buffer);
    return publicPath;
  }

  return `/uploads/${subfolder}/${file.filename}`;
};

/**
 * File filter for images: allow jpg, jpeg, png, gif, webp, svg
 */
const imageFilter = (req, file, cb) => {
  const allowedExtensions = ['.jpg', '.jpeg', '.png', '.gif', '.webp', '.svg'];
  const ext = path.extname(file.originalname).toLowerCase();

  if (allowedExtensions.includes(ext)) {
    cb(null, true);
  } else {
    cb(new Error('Invalid file type. Only image files (jpg, jpeg, png, gif, webp, svg) are allowed.'), false);
  }
};

/**
 * File filter for certificates: allow images and pdf documents
 */
const certFilter = (req, file, cb) => {
  const allowedExtensions = ['.jpg', '.jpeg', '.png', '.gif', '.webp', '.svg', '.pdf'];
  const ext = path.extname(file.originalname).toLowerCase();

  if (allowedExtensions.includes(ext)) {
    cb(null, true);
  } else {
    cb(new Error('Invalid file type. Only image files (jpg, jpeg, png, gif, webp, svg) and PDF documents are allowed.'), false);
  }
};

/**
 * File filter for resume: PDF only
 */
const resumeFilter = (req, file, cb) => {
  const ext = path.extname(file.originalname).toLowerCase();

  if (ext === '.pdf') {
    cb(null, true);
  } else {
    cb(new Error('Invalid file type. Only PDF documents are allowed for resume.'), false);
  }
};

// Exported Multer middleware instances
const profileUpload = multer({
  storage: createStorage('profile'),
  fileFilter: imageFilter,
  limits: { fileSize: 5 * 1024 * 1024 } // 5MB limit
}).single('profile_image');

const projectUpload = multer({
  storage: createStorage('projects'),
  fileFilter: imageFilter,
  limits: { fileSize: 5 * 1024 * 1024 } // 5MB limit
}).single('image');

const certificateUpload = multer({
  storage: createStorage('certificates'),
  fileFilter: certFilter,
  limits: { fileSize: 10 * 1024 * 1024 } // 10MB limit
}).single('image');

const resumeUpload = multer({
  storage: createStorage('resume'),
  fileFilter: resumeFilter,
  limits: { fileSize: 10 * 1024 * 1024 } // 10MB limit
}).single('resume');

module.exports = {
  profileUpload,
  projectUpload,
  certificateUpload,
  resumeUpload,
  persistUploadedFile,
  createStorage,
  imageFilter,
  certFilter,
  resumeFilter
};
