/**
 * 虹启智AI指挥中心 - 文件上传路由
 * 晋江市虹启智信息咨询工作室 / 飞扬研发中心 / 负责人 吴赐虹
 */

import { Router, Request, Response } from 'express';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { dbUtils, generateId, now, db } from '../models/database.js';
import { AuthRequest } from '../middleware/auth.js';
import { config } from '../config/index.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// 确保上传目录存在
const uploadDir = path.resolve(__dirname, '../../', config.upload.dir);
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, uploadDir),
  filename: (_req, file, cb) => {
    const unique = `${Date.now()}-${Math.round(Math.random() * 1e9)}`;
    const ext = path.extname(file.originalname);
    cb(null, `${unique}${ext}`);
  },
});

const fileFilter: multer.Options['fileFilter'] = (_req, file, cb) => {
  const allowed = [
    'image/png', 'image/jpeg', 'image/jpg', 'image/gif', 'image/webp',
    'application/pdf',
    'application/json',
    'text/plain', 'text/csv',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  ];
  if (allowed.includes(file.mimetype) || file.originalname.endsWith('.md')) {
    cb(null, true);
  } else {
    cb(new Error('不支持的文件类型'));
  }
};

const upload = multer({
  storage,
  fileFilter,
  limits: { fileSize: config.upload.maxFileSize },
});

const router = Router();

// 上传文件
router.post('/', (req: AuthRequest, res: Response) => {
  upload.single('file')(req, res, (err: unknown) => {
    if (err) {
      if (err instanceof multer.MulterError) {
        return res.status(400).json({ error: `上传错误: ${err.message}` });
      }
      return res.status(400).json({ error: err instanceof Error ? err.message : '上传失败' });
    }

    if (!req.user) return res.status(401).json({ error: '未授权' });
    if (!req.file) return res.status(400).json({ error: '未提供文件' });

    const file = req.file;
    const id = generateId();
    const ts = now();

    dbUtils.createFile.run(
      id,
      req.user.id,
      null,
      file.originalname,
      file.filename,
      file.mimetype,
      file.size,
      path.join('uploads', file.filename),
      ts
    );

    res.status(201).json({
      file: {
        id,
        originalName: file.originalname,
        mimeType: file.mimetype,
        size: file.size,
        url: `/files/${file.filename}`,
      },
    });
  });
});

// 文件列表
router.get('/', (req: AuthRequest, res) => {
  if (!req.user) return res.status(401).json({ error: '未授权' });

  const files = dbUtils.getFilesByUser.all(req.user.id) as Array<{
    id: string;
    original_name: string;
    stored_name: string;
    mime_type: string;
    size: number;
    created_at: number;
  }>;

  res.json({
    files: files.map(f => ({
      id: f.id,
      originalName: f.original_name,
      mimeType: f.mime_type,
      size: f.size,
      url: `/files/${f.stored_name}`,
      createdAt: f.created_at,
    })),
  });
});

// 删除文件
router.delete('/:id', (req: AuthRequest, res) => {
  if (!req.user) return res.status(401).json({ error: '未授权' });

  const file = dbUtils.getFile.get(req.params.id) as
    | { user_id: string; stored_name: string }
    | undefined;

  if (!file || file.user_id !== req.user.id) {
    return res.status(404).json({ error: '文件不存在' });
  }

  // 删除物理文件
  const filePath = path.join(uploadDir, file.stored_name);
  if (fs.existsSync(filePath)) {
    fs.unlinkSync(filePath);
  }

  dbUtils.deleteFile.run(req.params.id);
  res.json({ message: '删除成功' });
});

export default router;