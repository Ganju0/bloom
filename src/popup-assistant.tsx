import { useEffect, useRef, useState } from 'react';
import { api } from './api';

type Reply = {
  question: string;
  answer: string;
  conversationLoaded: boolean;
  assistantName: string;
};

type Props = {
  activeApp: string;
  config?: { name: string; instructions: string };
  onConfigSaved?: (cfg: { name: string; instructions: string }) => void;
};

const QUICK_QUESTIONS = [
  'How do Settings and connections work?',
  'Show keyboard shortcuts',
  'Show recent actions',
  'How do context limits and Inspect work?',
];

export function PopupAssistant({ activeApp, config, onConfigSaved }: Props) {
  const [open, setOpen] = useState(false);
  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [replies, setReplies] = useState<Reply[]>([]);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(config?.name || 'Bloom Assistant');
  const [instructions, setInstructions] = useState(
    config?.instructions || 'Answer concisely and directly about Bloom settings, apps, and workflows.',
  );
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (config?.name) setName(config.name);
    if (config?.instructions) setInstructions(config.instructions);
  }, [config?.name, config?.instructions]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey && (e.key === 'k' || e.key === 'K')) {
        e.preventDefault();
        setOpen((v) => !v);
      } else if (e.key === 'Escape' && open) {
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  useEffect(() => {
    if (open) setTimeout(() => inputRef.current?.focus(), 0);
  }, [open]);

  async function ask(text: string) {
    const trimmed = text.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    setErr('');
    try {
      const res = (await api('assistantAsk', {
        question: trimmed,
        activeApp,
      })) as {
        answer: string;
        conversationLoaded: boolean;
        assistantName: string;
      };
      setReplies((prev) => [
        ...prev,
        {
          question: trimmed,
          answer: res.answer,
          conversationLoaded: res.conversationLoaded,
          assistantName: res.assistantName,
        },
      ]);
      setQuestion('');
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not reach assistant.');
    } finally {
      setBusy(false);
    }
  }

  async function saveConfig() {
    setBusy(true);
    setErr('');
    try {
      const res = (await api('assistantConfig', {
        name,
        instructions,
      })) as { name: string; instructions: string };
      onConfigSaved?.(res);
      setEditing(false);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not save assistant settings.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button
        type="button"
        className="popupAssistantTrigger"
        aria-label="Ask assistant (Alt+K)"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        style={{
          position: 'fixed',
          right: '12px',
          bottom: '12px',
          zIndex: 80,
          padding: '6px 11px',
          borderRadius: '999px',
          border: '1px solid var(--line, rgba(255,255,255,0.18))',
          background: 'var(--surface, rgba(24,24,30,0.92))',
          color: 'var(--ink, #f4f4f6)',
          fontSize: '12px',
          cursor: 'pointer',
        }}
      >
        Ask
      </button>
      {open && (
        <section
          role="dialog"
          aria-label="Popup Assistant"
          className="popupAssistantDialog"
          style={{
            position: 'fixed',
            right: '12px',
            bottom: '50px',
            width: 'min(360px, calc(100vw - 24px))',
            maxHeight: 'min(480px, calc(100vh - 80px))',
            display: 'flex',
            flexDirection: 'column',
            gap: '8px',
            padding: '12px',
            borderRadius: '14px',
            border: '1px solid var(--line, rgba(255,255,255,0.18))',
            background: 'var(--surface, rgba(22,22,28,0.97))',
            color: 'var(--ink, #f4f4f6)',
            boxShadow: '0 12px 32px rgba(0,0,0,0.38)',
            zIndex: 90,
            overflow: 'hidden',
            boxSizing: 'border-box',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
            <div>
              <strong style={{ display: 'block', fontSize: '13px' }}>{name}</strong>
              <small style={{ opacity: 0.72, fontSize: '11px' }}>
                {activeApp || 'Bloom'} · Conversation not loaded · No operator privileges
              </small>
            </div>
            <div style={{ display: 'flex', gap: '6px' }}>
              <button type="button" onClick={() => setEditing((v) => !v)} style={{ fontSize: '11px' }}>
                {editing ? 'Back' : 'Customize'}
              </button>
              <button type="button" aria-label="Close assistant" onClick={() => setOpen(false)} style={{ fontSize: '11px' }}>
                Close
              </button>
            </div>
          </div>

          {editing ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              <label style={{ fontSize: '12px' }}>
                Assistant name
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  style={{ width: '100%', boxSizing: 'border-box', marginTop: '3px' }}
                />
              </label>
              <label style={{ fontSize: '12px' }}>
                Instructions
                <textarea
                  rows={3}
                  value={instructions}
                  onChange={(e) => setInstructions(e.target.value)}
                  style={{ width: '100%', boxSizing: 'border-box', marginTop: '3px' }}
                />
              </label>
              <button type="button" disabled={busy} onClick={saveConfig}>
                Save assistant settings
              </button>
            </div>
          ) : (
            <>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px' }}>
                {QUICK_QUESTIONS.map((q) => (
                  <button
                    key={q}
                    type="button"
                    disabled={busy}
                    onClick={() => ask(q)}
                    style={{ fontSize: '11px', padding: '3px 7px' }}
                  >
                    {q}
                  </button>
                ))}
              </div>

              <div
                style={{
                  flex: 1,
                  minHeight: '64px',
                  maxHeight: '220px',
                  overflowY: 'auto',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '8px',
                  fontSize: '12px',
                }}
              >
                {replies.length === 0 ? (
                  <p style={{ margin: 0, opacity: 0.78 }}>
                    Ask about Bloom settings, shortcuts, permissions, or recent actions. Your active character chat is never loaded.
                  </p>
                ) : (
                  replies.map((r, i) => (
                    <div key={i} style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                      <strong>{r.question}</strong>
                      <span>{r.answer}</span>
                    </div>
                  ))
                )}
              </div>

              {err && <small role="alert">{err}</small>}

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  ask(question);
                }}
                style={{ display: 'flex', gap: '6px' }}
              >
                <input
                  ref={inputRef}
                  aria-label="Ask Bloom assistant"
                  placeholder="Ask about settings, shortcuts, or this app…"
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                  style={{ flex: 1, minWidth: 0 }}
                />
                <button type="submit" disabled={busy || !question.trim()}>
                  Send
                </button>
              </form>
            </>
          )}
        </section>
      )}
    </>
  );
}
