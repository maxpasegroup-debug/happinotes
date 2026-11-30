import { Router } from 'express';
import multer from 'multer';
import rateLimit from 'express-rate-limit';
import { authenticate, requireAdmin } from '../middleware';
import { AdminAssistantTurn } from '../models/AdminAssistantTurn';
import { Content, HappyBite } from '../models';
import { answerPanel, describeThumbnail, modes, panelEvidence } from '../services/adminAssistant';
import { emitCatalogChanged, emitHappyBitesChanged } from '../services/realtime';
import { validateImageUpload } from '../utils/mediaValidation';
import { AppError, BadRequestError, NotFoundError } from '../utils/errors';

const router = Router();
router.use(authenticate, requireAdmin, (_req, res, next) => {
  res.setHeader('Cache-Control', 'private, no-store');
  res.vary('Authorization');
  next();
});
const generationLimit = rateLimit({ windowMs: 60000, max: 10, standardHeaders: true, legacyHeaders: false,
  keyGenerator: req => String(req.user!._id), message: { message: 'Please wait a minute before generating more responses.' } });
const visible = '-owner -requestId -__v';
const objectId = /^[0-9a-f]{24}$/i;

router.get('/history', async (req, res, next) => {
  try {
    const before = req.query.before;
    if (before !== undefined && (typeof before !== 'string' || !objectId.test(before))) throw new BadRequestError('Invalid history cursor.');
    const rows = await AdminAssistantTurn.find({ owner: req.user!._id, ...(before && { _id: { $lt: before } }) })
      .sort({ _id: -1 }).limit(31).select(visible).lean();
    res.json({ modes, turns: rows.slice(0, 30).reverse(), hasMore: rows.length > 30 });
  } catch (error) { next(error); }
});

router.post('/chat', generationLimit, async (req, res, next) => {
  try {
    const { question, mode, requestId } = req.body ?? {};
    if (typeof question !== 'string' || !question.trim() || question.length > 3000 ||
        !modes.some(item => item.id === mode) || typeof requestId !== 'string' || !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(requestId)) {
      throw new BadRequestError('Choose a mode and enter a question of up to 3,000 characters.');
    }
    const identity = { owner: req.user!._id, requestId };
    let turn = await AdminAssistantTurn.findOne(identity).select(visible).lean();
    if (!turn) {
      const [previous, evidence] = await Promise.all([
        AdminAssistantTurn.find({ owner: req.user!._id }).sort({ _id: -1 }).limit(5).select('question answer -_id').lean(),
        panelEvidence(mode, question.trim()),
      ]);
      const reply = await answerPanel(question.trim(), mode, evidence, previous.reverse());
      try {
        turn = await AdminAssistantTurn.findOneAndUpdate(identity,
          { $setOnInsert: { ...identity, question: question.trim(), mode, ...reply } },
          { new: true, upsert: true, runValidators: true }).select(visible).lean();
      } catch (error) {
        if ((error as { code?: number }).code !== 11000) throw error;
        turn = await AdminAssistantTurn.findOne(identity).select(visible).lean();
      }
    }
    if (!turn || turn.question !== question.trim() || turn.mode !== mode) throw new AppError('This request has changed. Send it again.', 409);
    res.json({ turn });
  } catch (error) { next(error); }
});

router.post('/history/:id/apply', async (req, res, next) => {
  try {
    if (!objectId.test(req.params.id)) throw new BadRequestError('Invalid message.');
    const identity = { _id: req.params.id, owner: req.user!._id };
    const turn = await AdminAssistantTurn.findOne(identity).select(visible).lean();
    if (!turn?.proposal) throw new NotFoundError('No proposed edit was found.');
    const edit = turn.proposal;
    if (edit.appliedAt) { res.json({ turn }); return; }
    const field = edit.field;
    if (!['title', 'description', 'language'].includes(field) && !(edit.recordKind === 'bite' && field === 'category')) throw new BadRequestError('Unsupported edit.');
    const filter = { _id: edit.recordId, updatedAt: edit.revision ?? { $exists: false }, [field]: edit.before || { $in: [null, ''] } };
    // Only editorial text is writable here. The revision and prior value fence
    // concurrent changes, including records created before timestamps existed.
    const update = { $set: { [field]: edit.after } };
    const options = { new: true, runValidators: true };
    let matches = false;
    if (edit.recordKind === 'content') {
      const updated = await Content.findOneAndUpdate(filter, update, options).select('_id contentType');
      if (updated) emitCatalogChanged('updated', String(updated._id), updated.contentType);
      matches = !!updated || !!await Content.exists({ _id: edit.recordId, [field]: edit.after });
    } else if (edit.recordKind === 'bite') {
      const updated = await HappyBite.findOneAndUpdate(filter, update, options).select('_id');
      if (updated) emitHappyBitesChanged();
      matches = !!updated || !!await HappyBite.exists({ _id: edit.recordId, [field]: edit.after });
    }
    if (!matches) throw new AppError('This item changed after the suggestion. Ask for a fresh edit.', 409);
    const saved = await AdminAssistantTurn.findOneAndUpdate(identity, { $set: { 'proposal.appliedAt': new Date() } }, { new: true }).select(visible).lean();
    res.json({ turn: saved });
  } catch (error) { next(error); }
});

const imageUpload = multer({ storage: multer.memoryStorage(), limits: { files: 1, fileSize: 2 * 1024 * 1024, fields: 1, fieldSize: 1024 } }).single('thumbnail');
router.post('/thumbnail', generationLimit, (req, res, next) => {
  imageUpload(req, res, error => error ? next(new BadRequestError('Choose one thumbnail under 2 MB for analysis.')) : next());
}, async (req, res, next) => {
  try {
    if (!req.file) throw new BadRequestError('Choose a thumbnail first.');
    const invalid = validateImageUpload(req.file);
    if (invalid) throw new BadRequestError(invalid);
    const title = typeof req.body.title === 'string' ? req.body.title.trim().slice(0, 180) : '';
    res.json({ description: (await describeThumbnail(req.file, title)).slice(0, 2000) });
  } catch (error) { next(error); }
});

export default router;
