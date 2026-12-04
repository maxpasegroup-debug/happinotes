import { recordSystemRequest } from './services/systemMetrics';
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import routes from './routes';
import { errorHandler } from './middleware';
import path from 'path';
import { corsConfiguration } from './config/cors';

const app = express();
app.set('trust proxy', 1);
app.use(
  helmet({
    crossOriginResourcePolicy: { policy: 'cross-origin' },
  })
);
app.use(
  cors(corsConfiguration.httpOptions)
);
app.use(recordSystemRequest);
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.get('/health', (_req, res) => {
  res.json({ success: true, message: 'Happinotes Backend is running' });
});
const mediaStorageDir = process.env.MEDIA_STORAGE_DIR || path.join(process.cwd(), 'uploads');
app.use('/uploads', express.static(mediaStorageDir, {
  fallthrough: true,
  maxAge: '1h',
}));
app.use('/api', routes);
app.use(routes);
app.use(errorHandler);
export default app;
