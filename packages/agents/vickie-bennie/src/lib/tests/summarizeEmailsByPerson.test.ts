import { Context, TYPES } from '@codestrap/developer-foundations-types';

// mock container
jest.mock('../inversify.config', () => { 
  const get = jest.fn();
  const getAsync = jest.fn();
  return { container: { get, getAsync } };
});

import { container } from '../inversify.config';
import { summarizeEmailsByPerson } from '../functions/comsFunctions/SummarizeEmailsByPerson';

describe('summarizeEmailsByPerson (unit)', () => {
  beforeEach(() => {
    jest.resetAllMocks();
  });

  it('summarizes unread emails from a specific sender over the past week', async () => {
    // fake Gemini returns timeframe+sender
    const fakeGemini = jest.fn().mockResolvedValue(
      '```json\n{"timeframe":"past week","sender":"bob@codestrap.me"}\n```'
    );

    // fake OfficeService returns messages, some from bob, some not
    const fakeOfficeService = {
      readEmailHistory: jest.fn().mockResolvedValue({
        messages: [
          {
            subject: 'Project Update',
            from: 'Bob Jones <bob@codestrap.me>',
            body: 'Here is the latest update...',
            id: 'm1',
            threadId: 't1',
          },
          {
            subject: 'Random',
            from: 'someoneelse@codestrap.me',
            body: 'not from bob',
            id: 'm2',
            threadId: 't2',
          },
          {
            subject: 'FYI',
            from: 'bob@codestrap.me',
            body: 'another note',
            id: 'm3',
            threadId: 't3',
          },
        ],
      }),
    };

    // wire the fakes into our mocked container
    (container.get as jest.Mock).mockImplementation((token: symbol) => {
      if (token === TYPES.GeminiService) return fakeGemini;
      throw new Error('unexpected container.get token');
    });

    (container.getAsync as jest.Mock).mockImplementation(async (token: symbol) => {
      if (token === TYPES.OfficeService) return fakeOfficeService;
      throw new Error('unexpected container.getAsync token');
    });

    // minimal context; mailbox pulled from userId or email in your function
    const context: Context = { requestId: 'r1', status: 0, userId: 'me@codestrap.me' };

    const task = 'Summarize all emails from Bob Jones <bob@codestrap.me> in the last week';
    const result = await summarizeEmailsByPerson(context, undefined, task);

    // assertions
    expect(fakeGemini).toHaveBeenCalled();
    expect(fakeOfficeService.readEmailHistory).toHaveBeenCalled();
    expect(result.mailbox).toBe('me@codestrap.me');
    expect(result.sender).toBe('bob@codestrap.me');
    expect(result.timeframe).toBe('past week');
    // only messages from bob remain
    expect(result.messages.map(m => m.id)).toEqual(['m1', 'm3']);
    expect(result.summary).toContain('Found 2 unread emails from bob@codestrap.me');
  });
});
