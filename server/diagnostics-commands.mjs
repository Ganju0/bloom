// @ts-check
import { ensure, clean } from './validation.mjs';
import { DIAGNOSTIC_SYSTEM_PROMPT } from './diagnostics.mjs';
import { complete } from './inference.mjs';

export function diagnosticsCommands({ getRoom, diagnostics, all, connections, one, fetcher, changed, publish }) {
  return {
    diagnosticSettings(p) {
      let result = {};
      if (p.room != null && p.room !== '') getRoom(p.room);
      result = {
        diagnostics: {
          ...diagnostics.setEnabled(!!p.enabled, p.expectedRevision),
          disclosures: diagnostics.listDisclosures(30, p.room || null),
        },
      };
      return publish(p, result);
    },
    diagnosticPreview(p) {
      getRoom(p.room);
      const conns = all('SELECT id,name,url,models,provider ' + connections);
      let conn = p.connectionId ? conns.find((c) => c.id === p.connectionId) : null;
      let modelId = String(p.modelId || '').trim();
      if (!conn) {
        conn = conns.find((c) => {
          try {
            return JSON.parse(c.models || '[]').length > 0;
          } catch {
            return false;
          }
        }) || conns[0];
      }
      ensure(conn, 'Connect a model API before explaining a failed job.');
      const models = JSON.parse(conn.models || '[]');
      if (!modelId) modelId = models[0] || '';
      ensure(modelId && (!models.length || models.includes(modelId)), 'Choose an available model on the selected connection.');
      return diagnostics.preview({
        room: p.room,
        jobId: p.jobId,
        connection: conn,
        modelId,
      });
    },
    async diagnosticExplain(p) {
      getRoom(p.room);
      const conn = one('SELECT * ' + connections + ' WHERE id=?', p.connectionId);
      ensure(conn, 'The approved model connection is no longer available.');
      const models = JSON.parse(conn.models || '[]');
      ensure(
        !models.length || models.includes(p.modelId),
        'The approved model is no longer available on this connection.',
      );
      const claimed = diagnostics.claimApproval({
        approvalId: p.approvalId,
        room: p.room,
        jobId: p.jobId,
        connectionId: p.connectionId,
        modelId: p.modelId,
        connectionUrl: conn.url,
      });
      const messages = [
        { role: 'system', content: DIAGNOSTIC_SYSTEM_PROMPT },
        { role: 'user', content: JSON.stringify(claimed.report, null, 2) },
      ];
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(Error('Diagnostic request timed out.')), 60000);
      let text = '';
      try {
        await complete(
          fetcher,
          conn,
          { model: claimed.modelId, params: { max_tokens: 450, temperature: 0.2 } },
          messages,
          false,
          controller.signal,
          (fragment) => {
            text += fragment;
          },
          { tools: null },
        );
        const explanation = clean(text, 4000) || 'No explanation was returned by the model.';
        const summary = `Explained ${claimed.report.stage} (${claimed.report.errorCode}) via ${claimed.destinationRemote ? 'Remote' : 'Local'} · ${claimed.modelId}`;
        const disclosure = diagnostics.recordDisclosure({
          approvalId: claimed.approvalId,
          room: claimed.room,
          chat: claimed.chat,
          turn: claimed.turn,
          jobId: claimed.jobId,
          workflowName: claimed.workflowName,
          destinationLabel: claimed.destinationLabel,
          destinationRemote: claimed.destinationRemote,
          status: 'ok',
          summary,
          payloadJson: claimed.payloadJson,
          explanation,
        });
        changed(claimed.chat || '');
        return { explanation, disclosure };
      } catch (err) {
        const summary = `Diagnostic failed (${claimed.report.errorCode}) via ${claimed.destinationRemote ? 'Remote' : 'Local'} · ${claimed.modelId}`;
        diagnostics.recordDisclosure({
          approvalId: claimed.approvalId,
          room: claimed.room,
          chat: claimed.chat,
          turn: claimed.turn,
          jobId: claimed.jobId,
          workflowName: claimed.workflowName,
          destinationLabel: claimed.destinationLabel,
          destinationRemote: claimed.destinationRemote,
          status: 'failed',
          summary,
          payloadJson: claimed.payloadJson,
        });
        changed(claimed.chat || '');
        throw err;
      } finally {
        clearTimeout(timeout);
      }
      return publish(p);
    },
  };
}
