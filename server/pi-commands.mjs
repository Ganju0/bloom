// @ts-check
export function piCommands({ piAgent, tasks, appEdits, changed }) {
  return {
    piState: p => piAgent.state(p),
    piConfigure: p => piAgent.workspace.configure(p),
    piCodingModel: p => piAgent.setCodingModel(p),
    piFork: p => piAgent.workspace.fork(p),
    piSteer: p => piAgent.workspace.steer(p),
    piCanvasResult: p => piAgent.canvases.stage(p),
    piCanvasDismiss: p => piAgent.canvases.dismiss(p),
    piCanvasRestore: p => piAgent.canvases.restore(p),
    piCanvasPromote: p => piAgent.canvases.promote(p),
    piCreateSession: p => piAgent.createSession(p.title),
    piDeleteSession: p => piAgent.deleteSession(p.sessionId),
    piSend: p => piAgent.send(p),
    piStop: p => piAgent.stop(p.sessionId, p.jobId),
    piApplyProposal(p) {
      const out = piAgent.applyProposal(p.proposalId);
      tasks.revokeInvalid();
      appEdits.revokeInvalid();
      piAgent.revokeInvalid();
      changed();
      return out;
    },
    piDiscardProposal: p => piAgent.discardProposal(p.proposalId),
  };
}
