import { Router } from 'express';
import multer from 'multer';
import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { env } from '../config/env';
import rateLimit from 'express-rate-limit';
import { authenticate, requireAdmin } from '../middleware';
import { AdminAssistantTurn } from '../models/AdminAssistantTurn';
import { Content, HappyBite } from '../models';
import { networkReportReply } from '../services/assistantNetworkReport';
import { customerIpAnalytics } from '../services/customerIpAnalytics';
import { catalogSubject, panelReport, starterReportId } from '../services/adminAssistantReports';
import { adminPages, navigationReply } from '../services/adminNavigation';
import { answerPanel, describeThumbnail, describeTitle, modes, panelEvidence } from '../services/adminAssistant';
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

function readQuestion(value: unknown) {
  if (typeof value !== 'string' || !value.trim() || value.length > 3000) throw new BadRequestError('Enter a question of up to 3,000 characters.');
  return value.trim();
}

type ContextMessage = { question: string; answer: string };
type Conversation = { owner: string; before?: string } | { context: ContextMessage[] };
function readQuickContext(value: unknown): ContextMessage[] {
  if (!Array.isArray(value) || value.length > 5) throw new BadRequestError('Invalid quick chat context.');
  return value.map(item => {
    if (!item || typeof item.question !== 'string' || typeof item.answer !== 'string' ||
        item.question.length > 1200 || item.answer.length > 1200) throw new BadRequestError('Invalid quick chat message.');
    return { question: item.question, answer: item.answer };
  });
}

async function generateReply(conversation: Conversation, mode: string, question: string, currentPage?: string) {
  const direct = navigationReply(question, currentPage);
  if (direct) return direct;
  const preset = starterReportId(question);
  if (preset) return panelReport(preset);
  const previous = 'context' in conversation ? conversation.context : await AdminAssistantTurn.find({
    owner: conversation.owner, ...(conversation.before && { _id: { $lt: conversation.before } }),
  }).sort({ _id: -1 }).limit(5).select('question answer -_id').lean().then(rows => rows.reverse());
  const report = networkReportReply(question, previous, mode === 'security' || currentPage === '/admin/user-security');
  if (report && 'analytics' in report && report.analytics) return customerIpAnalytics(report.analytics);
  if (report?.answer) return report;
  const subject = catalogSubject(question);
  const namedPage = adminPages.filter(page => new RegExp('\\b' + page.label + '\\b', 'i').test(question))
    .sort((a, b) => b.label.length - a.label.length)[0];
  const evidenceMode = (namedPage || (subject && subject !== mode)) && mode !== 'manage' ? 'ask' : mode;
  const evidence = await panelEvidence(evidenceMode, question, currentPage);
  let reason = 'I couldn’t verify that specific detail from the available records.';
  try {
    const reply = await answerPanel(question, evidenceMode, evidence, previous);
    if (reply.sources.length || (!subject && !namedPage)) return reply;
  } catch (error) {
    if ((!subject && !namedPage) || !(error instanceof AppError) || ![429, 502, 503].includes(error.statusCode)) throw error;
    reason = 'The AI service couldn’t complete the custom query.';
  }
  if (subject) {
    const snapshot = await panelReport(subject);
    return { ...snapshot, answer: `${reason} Here is the general catalog report.\n\n${snapshot.answer}` };
  }
  return { answer: `${reason} ${namedPage.description}`, sources: [namedPage.label],
    navigation: { label: namedPage.label, href: namedPage.href, automatic: false } };
}

function describeNavigationLink(reply: Awaited<ReturnType<typeof generateReply>>) {
  if ('navigation' in reply && reply.navigation?.automatic) {
    reply.navigation.automatic = false;
    reply.answer = `Use the link below to open ${reply.navigation.label}.`;
  }
}

router.get('/modes', (_req, res) => { res.json({ modes }); });

const quickEditAudience = 'admin-quick-chat-catalog-edit';
router.post('/quick-chat', generationLimit, async (req, res, next) => {
  try {
    const question = readQuestion(req.body?.question);
    const { mode, currentPage, context = [], regenerate } = req.body;
    if (!modes.some(item => item.id === mode)) throw new BadRequestError('Choose a chat mode.');
    const reply = await generateReply({ context: readQuickContext(context) }, mode, question, currentPage);
    if (regenerate === true) describeNavigationLink(reply);
    // Keep the reviewed proposal in the open window without creating a history row.
    const approval = 'proposal' in reply && reply.proposal ? jwt.sign({ proposal: reply.proposal }, env.JWT_SECRET,
      { algorithm: 'HS256', audience: quickEditAudience, subject: String(req.user!._id), expiresIn: '1h' }) : undefined;
    const now = new Date();
    res.json({ turn: { _id: randomUUID(), mode, question, createdAt: now, updatedAt: now, ...reply, approval } });
  } catch (error) { next(error); }
});

router.get('/history', async (req, res, next) => {
  try {
    const before = req.query.before;
    if (before !== undefined && (typeof before !== 'string' || !objectId.test(before))) throw new BadRequestError('Invalid history cursor.');
    const q = req.query.q ?? '';
    if (typeof q !== 'string' || q.length > 160 || q.includes('\0')) throw new BadRequestError('Search with up to 160 text characters.');
    const pattern = q.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const search = pattern ? new RegExp(pattern, 'i') : undefined;
    const rows = await AdminAssistantTurn.find({ owner: req.user!._id, ...(before && { _id: { $lt: before } }),
      ...(search && { $or: [{ question: search }, { answer: search }] }) })
      .sort({ _id: -1 }).limit(31).select(visible).lean();
    res.json({ modes, turns: rows.slice(0, 30).reverse(), hasMore: rows.length > 30 });
  } catch (error) { next(error); }
});

router.post('/chat', generationLimit, async (req, res, next) => {
  try {
    const { mode, requestId } = req.body ?? {};
    const question = readQuestion(req.body?.question);
    if (!modes.some(item => item.id === mode) || typeof requestId !== 'string' || !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(requestId)) {
      throw new BadRequestError('Choose a mode and enter a question of up to 3,000 characters.');
    }
    const identity = { owner: req.user!._id, requestId };
    let turn = await AdminAssistantTurn.findOne(identity).select(visible).lean();
    if (!turn) {
      const reply = await generateReply({ owner: String(identity.owner) }, mode, question, req.body.currentPage);
      try {
        turn = await AdminAssistantTurn.findOneAndUpdate(identity,
          { $setOnInsert: { ...identity, question, mode, ...reply } },
          { new: true, upsert: true, runValidators: true }).select(visible).lean();
      } catch (error) {
        if ((error as { code?: number }).code !== 11000) throw error;
        turn = await AdminAssistantTurn.findOne(identity).select(visible).lean();
      }
    }
    if (!turn || turn.question !== question || turn.mode !== mode) throw new AppError('This request has changed. Send it again.', 409);
    res.json({ turn });
  } catch (error) { next(error); }
});

router.patch('/history/:id', generationLimit, async (req, res, next) => {
  try {
    if (!objectId.test(req.params.id)) throw new BadRequestError('Invalid message.');
    const identity = { owner: req.user!._id, _id: req.params.id };
    const question = readQuestion(req.body?.question);
    const previous = await AdminAssistantTurn.findOne(identity).select(visible).lean();
    if (!previous) throw new NotFoundError('Message no longer exists.');
    const conflict = () => new AppError('This message changed. Refresh chat history before editing it again.', 409);
    if (previous.updatedAt.toISOString() !== req.body.updatedAt) throw conflict();
    const reply = await generateReply({ owner: String(identity.owner), before: req.params.id }, previous.mode, question, req.body.currentPage);
    describeNavigationLink(reply);
    const turn = await AdminAssistantTurn.findOneAndUpdate({ ...identity, updatedAt: previous.updatedAt }, {
      $set: { question, ...reply },
      $unset: { ...(!('networkReport' in reply) && { networkReport: 1 }), ...(!('navigation' in reply) && { navigation: 1 }), ...(!('proposal' in reply) && { proposal: 1 }) },
    }, { new: true, runValidators: true }).select(visible).lean();
    if (!turn) throw conflict();
    res.json({ turn });
  } catch (error) { next(error); }
});

router.delete('/history/:id', async (req, res, next) => {
  try {
    if (!objectId.test(req.params.id)) throw new BadRequestError('Invalid message.');
    const { deletedCount } = await AdminAssistantTurn.deleteOne({ owner: req.user!._id, _id: req.params.id });
    if (!deletedCount) throw new NotFoundError('Message no longer exists.');
    res.sendStatus(204);
  } catch (error) { next(error); }
});

router.delete('/history', async (req, res, next) => {
  try {
    await AdminAssistantTurn.deleteMany({ owner: req.user!._id });
    res.sendStatus(204);
  } catch (error) { next(error); }
});

type CatalogEdit = { recordKind: string; recordId: unknown; field: string; before?: string | null; after: string; revision?: Date | string | null };

async function applyCatalogEdit(edit: CatalogEdit) {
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
}

router.post('/quick-chat/apply', async (req, res, next) => {
  try {
    let edit: CatalogEdit;
    try {
      const claims = jwt.verify(req.body?.approval, env.JWT_SECRET, {
        algorithms: ['HS256'], audience: quickEditAudience, subject: String(req.user!._id),
      });
      if (typeof claims === 'string' || !claims.proposal) throw new Error();
      edit = claims.proposal;
    } catch {
      throw new BadRequestError('This suggestion is invalid or expired. Ask for a fresh edit.');
    }
    await applyCatalogEdit(edit);
    res.json({ appliedAt: new Date() });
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
    await applyCatalogEdit(edit);
    const saved = await AdminAssistantTurn.findOneAndUpdate({ ...identity, updatedAt: turn.updatedAt }, { $set: { 'proposal.appliedAt': new Date() } }, { new: true }).select(visible).lean();
    if (!saved) throw new AppError('The catalog edit was applied. Refresh chat history to see the current conversation.', 409);
    res.json({ turn: saved });
  } catch (error) { next(error); }
});

router.post('/title-description', generationLimit, async (req, res, next) => {
  try {
    const { kind, title, language = '' } = req.body ?? {};
    if (kind !== 'bite' && kind !== 'lifebook') throw new BadRequestError('Choose a Happy Bite or Life Book.');
    const maxTitle = kind === 'bite' ? 160 : 180;
    if (typeof title !== 'string' || !title.trim() || title.trim().length > maxTitle) throw new BadRequestError(`Enter a title of up to ${maxTitle} characters.`);
    if (typeof language !== 'string' || language.length > 160) throw new BadRequestError('Enter a language of up to 160 characters.');
    const description = await describeTitle(kind, title.trim(), language.trim());
    res.json({ description: description.slice(0, kind === 'bite' ? 2000 : 4000) });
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
