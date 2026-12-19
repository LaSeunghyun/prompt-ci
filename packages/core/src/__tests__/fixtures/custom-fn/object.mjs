// default export: result object
export default function (content) {
  const passed = content.length > 2;
  return { passed, score: passed ? 0.8 : 0.1, message: passed ? 'text is long enough' : 'text is too short' };
}
