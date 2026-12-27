// A sandbox can fabricate a notification. Only these fixed categories cross
// into app code. Never forward an exception, URL, stack or user input.
export const canvasIssues = ['recursion','syntax','reference','type','range','script','resource'];
export const canvasIssueBridge = `<script>
(()=>{
  const report = event => {
    const err=event.error || event.reason;
    const kind=/maximum call stack|too much recursion|stack overflow/i.test(err?.message || '') ? 'recursion'
      : err?.name==='SyntaxError' ? 'syntax' : err?.name==='ReferenceError' ? 'reference'
      : err?.name==='TypeError' ? 'type' : err?.name==='RangeError' ? 'range'
      : event.target?.tagName==='SCRIPT' ? 'resource'
      : event.target===window ? 'script' : '';
    if (!kind) return;
    removeEventListener('error',report,true);
    removeEventListener('unhandledrejection',report);
    parent.postMessage({type:'bloom:canvas-issue',kind},'*');
  };
  addEventListener('error',report,true);
  addEventListener('unhandledrejection',report);
})();
</script>`;

export function recentCanvasIssues() {
  const reports = new Map();
  const key = (chat,turn) => JSON.stringify([chat,turn.id,turn.revision || null]);
  return {
    save(chat,turn,kind) {
      const id=key(chat,turn);
      reports.delete(id);
      reports.set(id,{kind,at:Date.now()});
      if (reports.size>256) reports.delete(reports.keys().next().value);
    },
    read(chat,turn) {
      const report=reports.get(key(chat,turn));
      return report && Date.now()-report.at<3600000 ? report.kind : undefined;
    },
  };
}
