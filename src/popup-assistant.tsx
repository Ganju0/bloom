import { useEffect, useRef, useState } from 'react';
import { api } from './api';
import { pushEscapeLayer } from './ui';
import { isPhoneViewport } from './viewport';

type Proposal = {
  id: string;
  kind: string;
  title: string;
  description: string;
  chat: string;
  leaf: string | null;
  contextId: string | null;
  params?: Record<string, unknown>;
  autoApplied: false;
};

type JumpTarget = {
  app: string;
  section?: string;
  label: string;
};

type Reply = {
  question: string;
  answer: string;
  conversationLoaded: boolean;
  assistantName: string;
  jumpTarget?: JumpTarget;
  proposals?: Proposal[];
};

type Props = {
  activeApp: string;
  chatId?: string;
  config?: { name: string; instructions: string };
  onConfigSaved?: (cfg: { name: string; instructions: string }) => void;
  open?: boolean;
  onOpenChange?: (next: boolean) => void;
  hideTrigger?: boolean;
  onJumpToApp?: (app: string, section?: string) => void;
};

const QUICK_QUESTIONS = [
  'How do Settings and connections work?',
  'Show keyboard shortcuts',
  'Show recent actions',
  'How do context limits and Inspect work?',
];

export function PopupAssistant({
  activeApp,
  chatId,
  config,
  onConfigSaved,
  open: controlledOpen,
  onOpenChange,
  hideTrigger = false,
  onJumpToApp,
}: Props) {
  const [appliedIds, setAppliedIds] = useState<Record<string, boolean>>({});
  const [internalOpen, setInternalOpen] = useState(false);
  const open = controlledOpen ?? internalOpen;
  const setOpen = (next: boolean | ((prev: boolean) => boolean)) => {
    const value = typeof next === 'function' ? next(open) : next;
    if (onOpenChange) onOpenChange(value);
    else setInternalOpen(value);
  };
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
  const openerRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (config?.name) setName(config.name);
    if (config?.instructions) setInstructions(config.instructions);
  }, [config?.name, config?.instructions]);

  useEffect(() => {
    setAppliedIds({});
  }, [chatId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey && (e.key === 'k' || e.key === 'K')) {
        e.preventDefault();
        setOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    if (!open) return;
    openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const unreg = pushEscapeLayer(() => setOpen(false));
    const timer = !isPhoneViewport() ? window.setTimeout(() => inputRef.current?.focus(), 0) : undefined;
    return () => {
      unreg();
      if (timer !== undefined) clearTimeout(timer);
      const opener = openerRef.current;
      openerRef.current = null;
      if (opener && opener.isConnected) opener.focus({ preventScroll: true });
    };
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
        chat: chatId,
      })) as {
        answer: string;
        conversationLoaded: boolean;
        assistantName: string;
        jumpTarget?: JumpTarget;
        proposals?: Proposal[];
      };
      setReplies((prev) => [
        ...prev,
        {
          question: trimmed,
          answer: res.answer,
          conversationLoaded: res.conversationLoaded,
          assistantName: res.assistantName,
          jumpTarget: res.jumpTarget,
          proposals: res.proposals,
        },
      ]);
      setQuestion('');
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not reach assistant.');
    } finally {
      setBusy(false);
    }
  }

  function proposalKey(replyIndex: number, prop: Proposal) {
    return `${replyIndex}:${prop.chat}:${prop.leaf || ''}:${prop.id}`;
  }

  async function approveProposal(replyIndex: number, prop: Proposal) {
    const key = proposalKey(replyIndex, prop);
    if (busy || appliedIds[key]) return;
    setBusy(true);
    setErr('');
    try {
      const res = (await api('assistantApplyProposal', {
        proposalKind: prop.kind,
        chat: prop.chat,
        leaf: prop.leaf,
        contextId: prop.contextId,
        params: prop.params,
      })) as { applied?: boolean; action?: string; jumpTarget?: JumpTarget };
      if (res?.action === 'open_summary') {
        setOpen(false);
        onJumpToApp?.(res.jumpTarget?.app || 'chat', res.jumpTarget?.section || 'summary');
      } else if (res?.applied) {
        setAppliedIds((prev) => ({ ...prev, [key]: true }));
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not apply proposal.');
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
      {!hideTrigger && (
        <button
          type="button"
          className="popupAssistantTrigger"
          aria-label="Ask assistant (Alt+K)"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        >
          Ask
        </button>
      )}
      {open && (
        <section
          role="dialog"
          aria-modal="true"
          aria-label="Popup Assistant"
          className="glass popupAssistantDialog"
        >
          <div className="popupAssistantHead">
            <div className="popupAssistantTitle">
              <strong>{name}</strong>
              <small>
                {activeApp || 'Bloom'} · Local help (no model calls) · Conversation not loaded · No operator privileges
              </small>
            </div>
            <div className="popupAssistantActions">
              <button type="button" onClick={() => setEditing((v) => !v)}>
                {editing ? 'Back' : 'Customize'}
              </button>
              <button type="button" aria-label="Close assistant" onClick={() => setOpen(false)}>
                Close
              </button>
            </div>
          </div>

          {editing ? (
            <div className="stack compact popupAssistantEdit">
              <label>
                Assistant name
                <input value={name} onChange={(e) => setName(e.target.value)} />
              </label>
              <label>
                Saved instructions (for future model help)
                <textarea
                  rows={3}
                  value={instructions}
                  onChange={(e) => setInstructions(e.target.value)}
                />
                <small>
                  Stored for future model-powered help. Local keyword answers do not run a model or follow custom instructions.
                </small>
              </label>
              <button type="button" className="primary" disabled={busy} onClick={saveConfig}>
                Save assistant settings
              </button>
            </div>
          ) : (
            <>
              <div className="popupAssistantChips" role="group" aria-label="Quick questions">
                {QUICK_QUESTIONS.map((q) => (
                  <button key={q} type="button" disabled={busy} onClick={() => ask(q)}>
                    {q}
                  </button>
                ))}
              </div>

              <div className="popupAssistantFeed">
                {replies.length === 0 ? (
                  <p className="popupAssistantEmpty">
                    Local keyword help for Bloom settings, shortcuts, permissions, or recent actions.
                    No model is called and your active character chat is never loaded.
                  </p>
                ) : (
                  replies.map((r, i) => (
                    <div key={i} className="popupAssistantTurn">
                      <strong>{r.question}</strong>
                      <span>{r.answer}</span>
                      {r.jumpTarget && onJumpToApp && (
                        <div className="row" style={{ marginTop: '6px' }}>
                          <button
                            type="button"
                            className="quiet"
                            onClick={() => {
                              setOpen(false);
                              onJumpToApp(r.jumpTarget!.app, r.jumpTarget!.section);
                            }}
                          >
                            {r.jumpTarget.label}
                          </button>
                        </div>
                      )}
                      {r.proposals && r.proposals.length > 0 && (
                        <div className="stack compact" style={{ marginTop: '6px' }}>
                          {r.proposals.map((prop) => {
                            const key = proposalKey(i, prop);
                            const done = !!appliedIds[key];
                            return (
                              <div key={key} className="row" style={{ justifyContent: 'space-between', gap: '8px' }}>
                                <small>
                                  <strong>{prop.title}</strong> — {prop.description}
                                </small>
                                <button
                                  type="button"
                                  className="quiet"
                                  disabled={busy || done}
                                  onClick={() => void approveProposal(i, prop)}
                                >
                                  {done ? 'Applied' : prop.kind === 'open_summary' ? 'Open tool' : 'Approve & apply'}
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>

              {err && <small role="alert">{err}</small>}

              <form
                className="popupAssistantForm"
                onSubmit={(e) => {
                  e.preventDefault();
                  void ask(question);
                }}
              >
                <input
                  ref={inputRef}
                  type="text"
                  aria-label="Ask Bloom assistant"
                  placeholder="Type a question about Bloom…"
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                />
                <button type="submit" className="primary" disabled={busy || !question.trim()}>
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
