import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { authenticate, requireAdmin } from '../middleware';
import { addCredential, copyCredential, listCredentials } from '../services/adminCredentials';

const router = Router();
router.use((_req, res, next) => {
  res.setHeader('Cache-Control', 'private, no-store');
  res.vary('Authorization');
  next();
});
router.use(authenticate, requireAdmin);
router.use(rateLimit({
  windowMs: 60_000, max: 60, standardHeaders: true, legacyHeaders: false,
  keyGenerator: req => String(req.user!._id),
  message: { message: 'Too many credential requests. Try again in a minute.' },
}));

router.get('/', async (req, res, next) => {
  try {
    const credentials = await listCredentials(String(req.user!._id));
    res.json({ credentials });
  } catch (error) { next(error); }
});

router.post('/', async (req, res, next) => {
  try {
    const credential = await addCredential(String(req.user!._id), req.body?.name, req.body?.value);
    res.status(201).json({ credential });
  } catch (error) { next(error); }
});

router.post('/:id/copy', async (req, res, next) => {
  try {
    const value = await copyCredential(String(req.user!._id), req.params.id);
    res.json({ value });
  } catch (error) { next(error); }
});

export default router;
