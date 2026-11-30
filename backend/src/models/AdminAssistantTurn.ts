import { Schema, model } from 'mongoose';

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
  proposal,
}, { timestamps: true });
schema.index({ owner: 1, _id: -1 });
schema.index({ owner: 1, requestId: 1 }, { unique: true });

export const AdminAssistantTurn = model('AdminAssistantTurn', schema);
