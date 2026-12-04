import { Schema, model } from 'mongoose';

const schema = new Schema({
  owner: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  name: { type: String, required: true, maxlength: 80 },
  sealedValue: { type: String, required: true, select: false },
});
schema.index({ owner: 1, name: 1 }, { unique: true, collation: { locale: 'en', strength: 2 } });

export const AdminCredential = model('AdminCredential', schema);
