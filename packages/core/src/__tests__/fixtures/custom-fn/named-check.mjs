// named export `check`, async (returns a Promise)
export async function check(content) {
  return content.includes('async-ok');
}
