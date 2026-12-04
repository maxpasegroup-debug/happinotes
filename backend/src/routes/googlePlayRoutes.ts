import { Router, type RequestHandler } from 'express';
import multer from 'multer';
import rateLimit from 'express-rate-limit';
import { authenticate, requireAdmin } from '../middleware';
import { AppError, BadRequestError } from '../utils/errors';
import {
  changeListingScreenshot,
  screenshotByteLimit,
  getAnalytics,
  getApp,
  getApps,
  getConnectionStatus,
  getListingScreenshots,
  getOverview,
  getReleases,
  getReviews,
  syncGooglePlay,
} from '../services/googlePlayConsole';

const router = Router();
router.use(authenticate, requireAdmin);
router.use(rateLimit({ windowMs: 60_000, max: 120, standardHeaders: true, legacyHeaders: false }));
router.use((_req, res, next) => { res.setHeader('Cache-Control', 'private, no-store'); next(); });

function packageName(req: { params: { packageName?: string } }): string {
  const value = req.params.packageName;
  if (!value) throw new BadRequestError('Package name is required.');
  return value;
}

router.get('/sync-status', async (_req, res, next) => {
  try { res.json(await getConnectionStatus()); } catch (error) { next(error); }
});

router.post('/sync', async (_req, res, next) => {
  try { res.json(await syncGooglePlay()); } catch (error) { next(error); }
});

router.get('/overview', async (_req, res, next) => {
  try { res.json(await getOverview()); } catch (error) { next(error); }
});

router.get('/apps', async (_req, res, next) => {
  try { res.json({ apps: await getApps() }); } catch (error) { next(error); }
});

router.get('/apps/:packageName', async (req, res, next) => {
  try { res.json(await getApp(packageName(req))); } catch (error) { next(error); }
});

router.get('/apps/:packageName/releases', async (req, res, next) => {
  try { res.json(await getReleases(packageName(req))); } catch (error) { next(error); }
});

router.get('/apps/:packageName/tracks', async (req, res, next) => {
  try { res.json(await getReleases(packageName(req))); } catch (error) { next(error); }
});

router.get('/apps/:packageName/screenshots', async (req, res, next) => {
  try {
    const language = req.query.language;
    if (language !== undefined && typeof language !== 'string') throw new BadRequestError('Invalid listing language.');
    res.json(await getListingScreenshots(packageName(req), language));
  } catch (error) { next(error); }
});

const groupPath = '/apps/:packageName/screenshots/:language/:type';
const screenshotPath = groupPath + '/:imageId';
const screenshotUpload = multer({
  storage: multer.memoryStorage(),
  limits: { files: 1, fields: 0, fileSize: screenshotByteLimit + 1 },
}).single('image');

const readScreenshotUpload: RequestHandler = (req, res, next) => {
  screenshotUpload(req, res, error => {
    if (!error) return next();
    if (error.code === 'LIMIT_FILE_SIZE') return next(new AppError('Choose an image up to 8 MB.', 413));
    next(new BadRequestError('Attach a single JPEG or PNG screenshot.'));
  });
};

router.post(groupPath, readScreenshotUpload, async (req, res, next) => {
  try {
    if (!req.file) throw new BadRequestError('Choose a screenshot to upload.');
    const { language, type } = req.params;
    const result = await changeListingScreenshot(packageName(req), language, type, { kind: 'add', file: req.file });
    res.status(201).json(result);
  } catch (error) { next(error); }
});

router.put(screenshotPath, readScreenshotUpload, async (req, res, next) => {
  try {
    if (!req.file) throw new BadRequestError('Choose a replacement screenshot.');
    const { language, type, imageId } = req.params;
    res.json(await changeListingScreenshot(packageName(req), language, type, { kind: 'replace', imageId, file: req.file }));
  } catch (error) { next(error); }
});

router.delete(screenshotPath, async (req, res, next) => {
  try {
    const { language, type, imageId } = req.params;
    res.json(await changeListingScreenshot(packageName(req), language, type, { kind: 'delete', imageId }));
  } catch (error) { next(error); }
});

router.get('/apps/:packageName/reviews', async (req, res, next) => {
  try {
    const starRating = typeof req.query.starRating === 'string' ? Number(req.query.starRating) : undefined;
    if (starRating !== undefined && (!Number.isInteger(starRating) || starRating < 1 || starRating > 5)) throw new BadRequestError('Star rating must be between 1 and 5.');
    const maxResults = typeof req.query.maxResults === 'string' ? Number(req.query.maxResults) : undefined;
    if (maxResults !== undefined && (!Number.isInteger(maxResults) || maxResults < 1 || maxResults > 100)) throw new BadRequestError('Review page size must be between 1 and 100.');
    res.json(await getReviews(packageName(req), {
      pageToken: typeof req.query.pageToken === 'string' ? req.query.pageToken : undefined,
      maxResults,
      starRating,
      search: typeof req.query.search === 'string' ? req.query.search.slice(0, 120) : undefined,
    }));
  } catch (error) { next(error); }
});

router.get('/apps/:packageName/analytics', async (req, res, next) => {
  try { res.json(await getAnalytics(packageName(req))); } catch (error) { next(error); }
});

export default router;
