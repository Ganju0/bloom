import { useEffect, useRef, useState } from 'react';
import {
  api,
  branch,
  type Action,
  type ConsistencyTrial,
  type Room,
  type Thread,
} from './api';
import { Btn } from './ui';
import type { Inspection, Prompt, PromptProfile } from './inspector';

export function ConsistencyPanel({
  thread,
  act,
  room,
  initialMemberId,
  profile,
  draft,
  back,
  preview,
}: {
  thread: Thread;
  act: Action;
  room?: Room;
  initialMemberId?: string;
  profile: PromptProfile;
  draft: { text?: string; image?: boolean };
  back: () => void;
  preview: (result: Prompt) => React.ReactNode;
}) {
  const [opened, setOpened] = useState(thread.chat);
  const activeMembers = (room?.group?.members || []).filter((m) => m.active);
  const [memberId, setMemberId] = useState(
    () => (initialMemberId && activeMembers.some((m) => m.id === initialMemberId) ? initialMemberId : activeMembers[0]?.id || ''),
  );
  const effectiveMemberId = activeMembers.some((m) => m.id === memberId)
    ? memberId
    : activeMembers[0]?.id || '';
  const targetMember = activeMembers.find((m) => m.id === effectiveMemberId) || null;
  const isGroup = !!room?.group;
  const trial: ConsistencyTrial | null = isGroup
    ? (effectiveMemberId ? thread.consistencyTrials?.[effectiveMemberId] || null : null)
    : thread.consistencyTrial || null;
  const [request, setRequest] = useState(trial?.request || '');
  const [refinement, setRefinement] = useState('');
  const [busy, setBusy] = useState<'' | 'suggest' | 'try' | 'inspect' | 'decide'>('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [inspected, setInspected] = useState<Prompt | null>(null);
  const [showInspect, setShowInspect] = useState(false);
  const prevMemberRef = useRef(effectiveMemberId);
  useEffect(() => {
    if (prevMemberRef.current === effectiveMemberId) return;
    prevMemberRef.current = effectiveMemberId;
    setMemberId(effectiveMemberId);
    setShowInspect(false);
    setInspected(null);
    setError('');
    setNotice('');
    setRefinement('');
    setRequest(thread.consistencyTrials?.[effectiveMemberId]?.request || '');
  }, [effectiveMemberId, thread.consistencyTrials]);

  const stale =
    busy !== 'decide' &&
    (opened.id !== thread.chat.id ||
      opened.leaf !== thread.chat.leaf ||
      opened.contextId !== thread.chat.contextId);
  const hasModel = !!(profile.connection && profile.model);
  const path = branch(thread);
  const currentReply =
    trial?.comparedTurnId
      ? path.find((t) => t.id === trial.comparedTurnId)
      : !isGroup && path.at(-1)?.role === 'assistant'
        ? path.at(-1)
        : null;

  async function suggest(isRefinement: boolean) {
    if (busy || stale || !hasModel) return;
    const textVal = (isRefinement ? refinement : request).trim();
    if (!textVal) {
      setError(
        isRefinement
          ? 'Describe how you want to refine the adjustment.'
          : 'Describe the change you want in plain language.',
      );
      return;
    }
    setBusy('suggest');
    setError('');
    setNotice('');
    setShowInspect(false);
    setInspected(null);
    try {
      const res = await act('consistencySuggest', {
        chat: opened.id,
        leaf: opened.leaf,
        contextId: opened.contextId,
        ...(isGroup ? { memberId: effectiveMemberId } : {}),
        request: isRefinement ? trial?.request || request.trim() : textVal,
        ...(isRefinement ? { refinement: textVal } : {}),
        profile,
      });
      if (res?.trial) {
        if (isRefinement) setRefinement('');
        setNotice('Suggested one branch prompt adjustment. Inspect it or try a reply below.');
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not suggest an adjustment.');
    } finally {
      setBusy('');
    }
  }

  async function toggleInspect() {
    if (!trial || busy || stale) return;
    if (showInspect) {
      setShowInspect(false);
      return;
    }
    setBusy('inspect');
    setError('');
    try {
      const data = await api<Inspection>('consistencyInspect', {
        chat: opened.id,
        leaf: opened.leaf,
        contextId: opened.contextId,
        ...(isGroup ? { memberId: effectiveMemberId } : {}),
        profile,
        text: draft.text,
        image: draft.image,
      });
      if ('error' in data) {
        setError(data.error);
      } else if ('unavailable' in data) {
        setError('Prompt preview unavailable.');
      } else {
        setInspected(data);
        setShowInspect(true);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not inspect the proposed prompt.');
    } finally {
      setBusy('');
    }
  }

  async function tryReply() {
    if (!trial || busy || stale || !hasModel) return;
    setBusy('try');
    setError('');
    setNotice('');
    try {
      const res = await act('consistencyTry', {
        chat: opened.id,
        leaf: opened.leaf,
        contextId: opened.contextId,
        ...(isGroup ? { memberId: effectiveMemberId } : {}),
        profile,
      });
      if (res?.trial) {
        setNotice('Generated a trial reply without changing your active conversation.');
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not generate a trial reply.');
    } finally {
      setBusy('');
    }
  }

  async function decide(decision: 'keep' | 'discard') {
    if (busy || stale) return;
    setBusy('decide');
    setError('');
    setNotice('');
    try {
      const res = await act('consistencyDecide', {
        chat: opened.id,
        leaf: opened.leaf,
        contextId: opened.contextId,
        ...(isGroup ? { memberId: effectiveMemberId } : {}),
        decision,
      });
      if (res) {
        setShowInspect(false);
        setInspected(null);
        setRefinement('');
        if (decision === 'keep') {
          const nextCtx = typeof (res as { contextId?: string }).contextId === 'string'
            ? (res as { contextId?: string }).contextId!
            : thread.chat.contextId;
          setOpened((prev) => ({ ...prev, contextId: nextCtx }));
          setNotice('Kept on this branch. Reopening this chat preserves the adjustment.');
        } else {
          setNotice('Trial discarded. Active path, card, memories, and other branches are unchanged.');
        }
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not apply decision.');
    } finally {
      setBusy('');
    }
  }

  return (
    <div className="stack consistencyPanel">
      <div className="row">
        <Btn icon="ArrowLeft" label="Back to prompt" run={back} />
        <strong>Voice &amp; continuity trial</strong>
      </div>
      <small>
        {isGroup
          ? `Describe how ${targetMember?.name || 'the selected member'} should sound or feel differently in plain language. Bloom suggests one inspectable branch adjustment scoped only to that member.`
          : 'Describe how the character should sound or feel differently in plain language. Bloom suggests one inspectable change to an existing branch control (Author’s note or Chat system prompt) so you can try a reply before keeping or discarding it.'}
      </small>
      {isGroup && (
        <label>
          Target member
          <select
            value={effectiveMemberId}
            disabled={!!busy || stale || !activeMembers.length}
            onChange={(e) => {
              const nextId = e.target.value;
              setMemberId(nextId);
              setShowInspect(false);
              setInspected(null);
              setError('');
              setNotice('');
              setRefinement('');
              setRequest(thread.consistencyTrials?.[nextId]?.request || '');
            }}
          >
            {activeMembers.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
                {thread.consistencyTrials?.[m.id] ? ' · Trial' : ''}
              </option>
            ))}
          </select>
        </label>
      )}
      {stale && (
        <p role="alert">
          This branch changed while the trial was open. Go back and reopen Prompt inspector.
        </p>
      )}
      {!hasModel && (
        <p role="alert">Select a chat model before suggesting or trying an adjustment.</p>
      )}

      <label>
        What should change (and stay the same)?
        <textarea
          rows={3}
          value={request}
          disabled={!!busy || stale}
          onChange={(e) => setRequest(e.target.value)}
          placeholder="e.g. She trusts me now. Keep her dry humor, but stop making her suspicious of everything I say."
        />
      </label>
      <div className="row">
        <button
          type="button"
          className="primary"
          disabled={!!busy || stale || !hasModel || !request.trim()}
          onClick={() => void suggest(false)}
        >
          {busy === 'suggest' && !refinement ? 'Suggesting…' : trial ? 'Suggest new adjustment' : 'Suggest adjustment'}
        </button>
      </div>

      {error && <p role="alert">{error}</p>}
      {notice && <small role="status">{notice}</small>}

      {trial && (
        <div className="stack consistencyCard">
          <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: '6px' }}>
            <strong>
              {trial.control === 'note'
                ? `Author’s note (depth ${trial.proposedDepth ?? opened.depth ?? 4})`
                : 'Chat system prompt'}
            </strong>
            <small>{trial.model}</small>
          </div>
          <p style={{ margin: 0 }}>{trial.explanation}</p>
          <small>
            Will change: {(trial.affectedParts || []).join(', ')}. Original card, saved memories,
            and other branches stay untouched.
          </small>

          <details open>
            <summary>Exact prompt text change</summary>
            <div className="stack compact">
              <small>Before</small>
              <pre className="consistencyPre">
                {trial.previousText || '(empty)'}
              </pre>
              <small>After</small>
              <pre className="consistencyPre">{trial.proposedText}</pre>
            </div>
          </details>

          <div className="row consistencyActions">
            <button
              type="button"
              disabled={!!busy || stale}
              onClick={() => void toggleInspect()}
            >
              {busy === 'inspect'
                ? 'Loading prompt…'
                : showInspect
                  ? 'Hide exact prompt'
                  : 'Inspect exact prompt'}
            </button>
            <button
              type="button"
              className="primary"
              disabled={!!busy || stale || !hasModel}
              onClick={() => void tryReply()}
            >
              {busy === 'try' ? 'Generating trial…' : trial.trialText ? 'Try another reply' : 'Try reply at this turn'}
            </button>
          </div>

          {showInspect && inspected && (
            <div className="consistencyInspect">
              {preview(inspected)}
            </div>
          )}

          {trial.trialText && (
            <div className="stack compact consistencyCompare">
              <strong>Trial reply ({trial.trialModel || trial.model})</strong>
              <div className="consistencyReply">{trial.trialText}</div>
              {currentReply && (
                <details>
                  <summary>Current reply at this turn</summary>
                  <div className="consistencyReply">{currentReply.content}</div>
                </details>
              )}
            </div>
          )}

          <div className="stack compact">
            <label>
              Refine in plain language
              <input
                type="text"
                value={refinement}
                disabled={!!busy || stale || !hasModel}
                onChange={(e) => setRefinement(e.target.value)}
                placeholder="e.g. Keep her a bit warmer, still dry"
              />
            </label>
            <div className="row consistencyActions">
              <button
                type="button"
                disabled={!!busy || stale || !hasModel || !refinement.trim()}
                onClick={() => void suggest(true)}
              >
                {busy === 'suggest' && !!refinement ? 'Refining…' : 'Refine'}
              </button>
              <i />
              <button
                type="button"
                className="quiet"
                disabled={!!busy || stale}
                onClick={() => void decide('discard')}
              >
                Discard trial
              </button>
              <button
                type="button"
                className="primary"
                disabled={!!busy || stale}
                onClick={() => void decide('keep')}
              >
                Keep on this branch
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
