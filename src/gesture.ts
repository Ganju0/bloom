// The injected bridge sends the first port before the frame runs app code.
// A host reload replaces the iframe. Never accept a replacement handshake
// or a direct window message as evidence of a gesture.
export function bindGesture(element: HTMLIFrameElement, onInteract: (text: string) => void) {
  let port: MessagePort | undefined;
  function connect(event: MessageEvent) {
    if (port || !element.isConnected || event.origin !== 'null' ||
        event.source !== element.contentWindow || event.data?.type !== 'bloom:gesture' ||
        event.ports.length !== 1) return;
    port = event.ports[0];
    port.onmessage = ({data}) => {
      if (port && element.isConnected && typeof data === 'string' && data.length <= 240 && data.trim())
        onInteract(data.trim());
    };
  }
  window.addEventListener('message', connect);
  return () => {
    window.removeEventListener('message', connect);
    port?.close();
    port = undefined;
  };
}
