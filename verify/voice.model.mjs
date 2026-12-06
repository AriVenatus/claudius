// Property model: a voice session ends by itself when its channel stays empty, and only then.
// Runs the project's real VoiceManager.checkAlone / leave on a fake Discord port, rebuilt from the state on every step.
//   node --import tsx verify/voice.check.mjs
import { openDb } from '../src/db/index.ts';
import { ALONE_MS, VoiceManager } from '../src/voice/manager.ts';

// State: clock in steps of 30 s (0..8 = 4 min), whether a session exists, humans in its channel (0..1),
// aloneSince as a step number or null, and how often the audio connection was destroyed.
const STEP = 30_000;
const LAST = 8;
const db = openDb(':memory:');
const same = (x, y) => JSON.stringify(x) === JSON.stringify(y);

function run(state, fn) {
  const m = new VoiceManager({ db, llm: /** @type any */ (null), chat: /** @type any */ (null) }, null);
  let destroyed = state.destroyed;
  if (state.session) {
    const port = { id: 'g', humansIn: () => state.humans };
    const io = { playing: false, play: async () => {}, stop() {}, destroy: () => void destroyed++ };
    const session = { channelId: 'v', close() {} };
    /** @type any */ (m).live.set('g', { session, io, port, aloneSince: state.aloneSince === null ? null : state.aloneSince * STEP });
  }
  fn(m);
  const live = /** @type any */ (m).live.get('g');
  return { ...state, session: !!live, aloneSince: live ? (live.aloneSince === null ? null : live.aloneSince / STEP) : null, destroyed };
}

export const model = {
  name: 'voice: auto-leave after 2 minutes alone, leave, humans come and go',
  assumptions: [
    'one server, one session; the check runs every 30 s (the interval in src/bot.ts) and on voice state changes',
    'clock in whole 30 s steps up to 4 minutes; ALONE_MS is 2 minutes, so 4 steps',
    'joining is async and covered by test/voice.test.ts; the model starts with a session already joined',
  ],
  init: () => ({ clock: 0, session: true, humans: 1, aloneSince: null, destroyed: 0 }),
  terminal: (s) => s.clock === LAST || !s.session,
  actions: [
    {
      name: 'tick', // 30 s pass and the periodic check runs
      pre: (s) => s.clock < LAST,
      apply: (s) => {
        if (s.clock >= LAST) throw new Error('end of the model horizon');
        return run({ ...s, clock: s.clock + 1 }, (m) => m.checkAlone((s.clock + 1) * STEP));
      },
      post: (b, a) => {
        const clock = b.clock + 1;
        if (!b.session) return same(a, { ...b, clock }) || 'no session: a tick changes nothing';
        if (b.humans > 0) return same(a, { ...b, clock, aloneSince: null }) || 'with a human present the alone clock resets';
        if (b.aloneSince === null) return same(a, { ...b, clock, aloneSince: clock }) || 'the first empty check starts the alone clock';
        if ((clock - b.aloneSince) * STEP >= ALONE_MS) return same(a, { ...b, clock, session: false, aloneSince: null, destroyed: b.destroyed + 1 }) || 'after 2 minutes alone the session must end and the connection be destroyed once';
        return same(a, { ...b, clock }) || 'before 2 minutes alone the session stays';
      },
    },
    {
      name: 'humans',
      params: () => [{ n: 0 }, { n: 1 }],
      pre: (s, p) => s.session && s.humans !== p.n,
      apply: (s, p) => {
        if (!s.session || s.humans === p.n) throw new Error('nobody joins or leaves an empty bot-less channel in this model');
        return run({ ...s, humans: p.n }, (m) => m.checkAlone(s.clock * STEP));
      },
      post: (b, a, p) => {
        if (p.n > 0) return same(a, { ...b, humans: 1, aloneSince: null }) || 'someone coming back resets the alone clock';
        return same(a, { ...b, humans: 0, aloneSince: b.aloneSince ?? b.clock }) || 'everyone leaving starts the alone clock';
      },
    },
    {
      name: 'leave',
      pre: (s) => s.session,
      apply: (s) => {
        if (!s.session) throw new Error('no session to leave');
        return run(s, (m) => void m.leave('g'));
      },
      post: (b, a) => same(a, { ...b, session: false, aloneSince: null, destroyed: b.destroyed + 1 }) || '/leave must end the session and destroy the connection once',
    },
  ],
  invariants: [
    { name: 'destroyed-once-at-most', holds: (s) => s.destroyed <= 1 || 'the connection was destroyed twice' },
    { name: 'gone-means-destroyed', holds: (s) => s.session || s.destroyed === 1 || 'a session ended without destroying its connection' },
    { name: 'never-alone-too-long', holds: (s) => !s.session || s.aloneSince === null || (s.clock - s.aloneSince) * STEP < ALONE_MS || 'a session stayed 2 minutes alone' },
  ],
  liveness: [
    {
      name: 'an-empty-channel-is-left',
      from: (s) => s.session && s.humans === 0 && s.clock <= LAST - 5,
      to: (s) => !s.session || s.humans > 0,
    },
  ],
};
