import fs from 'node:fs/promises';
import path from 'node:path';
import { normalizeEventText } from './links.mjs';

export class State {
  constructor(file) {
    this.file = file;
    this.data = { events: {}, fingerprints: { url: {}, content: {}, event: {} }, pending: {}, conversations: {} };
  }

  async load() {
    try { this.data = JSON.parse(await fs.readFile(this.file, 'utf8')); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    this.data.events ??= {};
    this.data.fingerprints ??= { url: {}, content: {}, event: {} };
    this.data.fingerprints.url ??= {};
    this.data.fingerprints.content ??= {};
    this.data.fingerprints.event ??= {};
    this.data.pending ??= {};
    this.data.conversations ??= {};
  }

  has(eventId) { return Boolean(this.data.events[eventId]); }

  getEvent(eventId) { return this.data.events[eventId] ?? null; }

  async set(eventId, value) {
    this.data.events[eventId] = { ...value, updatedAt: new Date().toISOString() };
    await this.save();
  }

  findFingerprint(kind, fingerprint) {
    return this.data.fingerprints[kind]?.[fingerprint] ?? null;
  }

  findCompletedByUrls(urls) {
    const target = JSON.stringify([...urls].sort());
    return Object.values(this.data.events).find((event) =>
      event.status === 'completed' && Array.isArray(event.urls) && JSON.stringify([...event.urls].sort()) === target
    ) ?? null;
  }

  findSimilarCompletedEvent(canonicalEvent) {
    const title = normalizeEventText(canonicalEvent?.title);
    const number = normalizeEventText(canonicalEvent?.document_number);
    if (!title && !number) return null;
    return Object.values(this.data.events).find((event) => {
      if (event.status !== 'completed') return false;
      const storedTitle = normalizeEventText(event.canonicalEvent?.title || event.documentTitle);
      const storedNumber = normalizeEventText(event.canonicalEvent?.document_number);
      if (number && storedNumber && number === storedNumber) return true;
      if (title.length < 6 || storedTitle.length < 6) return false;
      return storedTitle.includes(title) || title.includes(storedTitle);
    }) ?? null;
  }

  getPending(key) { return this.data.pending[key] ?? null; }

  async requestConfirmation(eventId, eventValue, key, pendingValue) {
    const now = new Date().toISOString();
    this.data.events[eventId] = { ...eventValue, status: 'awaiting_confirmation', updatedAt: now };
    this.data.pending[key] = { ...pendingValue, createdAt: now };
    await this.save();
  }

  async clearPending(key) {
    delete this.data.pending[key];
    await this.save();
  }

  getConversation(key, ttlMs) {
    const conversation = this.data.conversations[key] ?? null;
    if (!conversation) return null;
    if (ttlMs && Date.now() - new Date(conversation.updatedAt).getTime() > ttlMs) return null;
    return conversation;
  }

  async setConversation(key, value) {
    this.data.conversations[key] = { ...value, history: [], updatedAt: new Date().toISOString() };
    await this.save();
  }

  async appendConversationTurn(key, question, answer, maxTurns = 6) {
    const conversation = this.data.conversations[key];
    if (!conversation) return;
    conversation.history = [...(conversation.history ?? []), { question, answer }].slice(-maxTurns);
    conversation.updatedAt = new Date().toISOString();
    await this.save();
  }

  async recordCompleted(eventId, value, { urlFingerprint, contentFingerprint, eventFingerprint }) {
    const record = { ...value, status: 'completed', updatedAt: new Date().toISOString() };
    this.data.events[eventId] = record;
    const duplicateRecord = {
      documentUrl: record.documentUrl,
      documentTitle: record.documentTitle,
      eventId,
      updatedAt: record.updatedAt
    };
    if (urlFingerprint) this.data.fingerprints.url[urlFingerprint] = duplicateRecord;
    if (contentFingerprint) this.data.fingerprints.content[contentFingerprint] = duplicateRecord;
    if (eventFingerprint) this.data.fingerprints.event[eventFingerprint] = duplicateRecord;
    await this.save();
  }

  async save() {
    await fs.mkdir(path.dirname(this.file), { recursive: true });
    const temp = `${this.file}.tmp`;
    await fs.writeFile(temp, JSON.stringify(this.data, null, 2));
    await fs.rename(temp, this.file);
  }
}
