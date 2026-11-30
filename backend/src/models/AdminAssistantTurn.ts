import { Schema, model } from 'mongoose';
import { adminPages } from '../services/adminNavigation';

const proposal = new Schema({
  recordKind: { type: String, enum: ['content', 'bite'], required: true },
  recordId: { type: Schema.Types.ObjectId, required: true },
  title: { type: String, required: true },
  field: { type: String, enum: ['title', 'description', 'language', 'category'], required: true },
  before: { type: String, default: '' },
  after: { type: String, required: true },
  revision: Date,
  appliedAt: Date,
}, { _id: false });

const schema = new Schema({
  owner: { type: Schema.Types.ObjectId, required: true },
  requestId: { type: String, required: true },
  mode: { type: String, required: true },
  question: { type: String, required: true },
  answer: { type: String, required: true },
  sources: [String],
  navigation: new Schema({
    label: { type: String, required: true },
    href: { type: String, enum: adminPages.map(page => page.href), required: true },
    automatic: { type: Boolean, default: false },
  }, { _id: false }),
  networkReport: new Schema({
    scope: { type: String, enum: ['customers', 'blocked', 'deletions'], required: true },
    query: String, limit: Number, ip: Boolean, location: Boolean,
  }, { _id: false }),
  proposal,
}, { timestamps: true });
schema.index({ owner: 1, _id: -1 });
schema.index({ owner: 1, requestId: 1 }, { unique: true });

export const AdminAssistantTurn = model('AdminAssistantTurn', schema);
