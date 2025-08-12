import { Context, MachineEvent } from '@codestrap/developer-foundations-types';
import { container } from '../../inversify.config';
import {
  OfficeService,
  GeminiService,
  TYPES,
  ReadEmailOutput,
} from '@codestrap/developer-foundations-types';
import { extractJsonFromBackticks } from '@codestrap/developer-foundations-utils';

/**
 * Summarize unread emails from a specific sender over a time window in the current user's mailbox.
 * - Parses timeframe + sender from `task` via Gemini
 * - Reads unread messages from the current mailbox since publishTime
 * - Filters messages by sender
 * - Returns a compact, deterministic summary + the filtered messages
 */
export async function summarizeEmailsByPerson(
  context: Context,
  event?: MachineEvent,
  task?: string
): Promise<{
  mailbox: string;
  sender: string;
  timeframe: string;
  messages: ReadEmailOutput['messages'];
  summary: string;
}> {
  // parse timeframe + sender via Gemini
  const system = `You extract parameters for an email summarization task.
Return ONLY JSON: {"timeframe":"...", "sender":"..."}.`;
  const userPrompt = `
Using the task below, extract:

timeframe: one of
- "past 15 minutes" (default if missing)
- "past hour"
- "past day"
- "past week"

sender: the specific sender's email address (e.g., "bob@codestrap.me")

Task:
${task ?? ''}

Return ONLY JSON exactly as:
{
  "timeframe": "past week" | "past day" | "past hour" | "past 15 minutes",
  "sender": "sender@example.com"
}
`;

  const gemini = container.get<GeminiService>(TYPES.GeminiService);
  const raw = await gemini(userPrompt, system);
  const extracted = extractJsonFromBackticks(
    raw.replace(/\,(?!\s*?[\{\[\"\'\w])/g, '') ?? '{}'
  );
  const { timeframe, sender } = JSON.parse(extracted) as {
    timeframe: string;
    sender: string;
  };

  // map timeframe → minutes
  let minutes = 15;
  switch ((timeframe || '').toLowerCase()) {
    case 'past hour':
      minutes = 60;
      break;
    case 'past day':
      minutes = 720; // convention: 12h window for "day"
      break;
    case 'past week':
      minutes = 7 * 24 * 60; // 10080
      break;
  }

  // use current user's mailbox (consistent with “my emails” queries)
  const mailbox =
    (typeof context.userId === 'string' && context.userId) ||
    (typeof context.email === 'string' && context.email) ||
    '';

  if (!mailbox) {
    throw new Error(
      'summarizeEmailsByPerson: could not determine mailbox from context.userId/context.email'
    );
  }
  if (!sender) {
    throw new Error('summarizeEmailsByPerson: sender email is required in the task.');
  }

  const publishTime = new Date(Date.now() - minutes * 60 * 1000).toISOString();

  // read mailbox email history (unread since publishTime)
  const office = await container.getAsync<OfficeService>(TYPES.OfficeService);
  const history = await office.readEmailHistory({
    email: mailbox,
    publishTime,
  });

  // filter by sender in From header
  const senderLc = sender.trim().toLowerCase();
  const filtered = (history?.messages ?? []).filter((m) => {
    const from = (m.from || '').toLowerCase();
    const angle = from.match(/<([^>]+)>/);
    const addr = (angle ? angle[1] : from).trim();
    return senderLc && addr.includes(senderLc);
  });

  // REPLACE THIS WITH LLM SUMMARIZATION

  const lines = filtered.slice(0, 25).map((m) => {
    const subj = (m.subject || '').trim();
    const body = (m.body || '').replace(/\s+/g, ' ').slice(0, 200);
    return `• ${subj || '(no subject)'} — ${body || '(no preview)'}`;
  });

  const summary = [
    `Found ${filtered.length} unread emails from ${sender} in ${timeframe || 'past 15 minutes'} (mailbox: ${mailbox}).`,
    ...lines,
  ].join('\n');

  return {
    mailbox,
    sender,
    timeframe: timeframe || 'past 15 minutes',
    messages: filtered,
    summary,
  };
}
