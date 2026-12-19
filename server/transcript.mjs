export function visibleReply(content) {
  return content
    .replace(/<think>[\s\S]*?(?:<\/think>|$)/gi, '')
    .replace(/\[\]\(#[^\n]*\)/g, '')
    .replace(/```html[\s\S]*?(?:```|$)/gi, '')
    .trim();
}

// Only accept the already selected branch. Leave placeholders literal so a
// character or persona name is never inserted from the surrounding profile.
export function textTranscript(path) {
  return path.map(({ role, content }) => {
    const user = role === 'user';
    const text = user ? content : visibleReply(content);
    return (user ? 'User' : 'Assistant') + '\n' + (text || '[No visible text]');
  }).join('\n\n') + '\n';
}
