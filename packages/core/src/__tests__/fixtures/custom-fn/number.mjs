// default export: number between 0 and 1
export default function (content) {
  return content.includes('good') ? 0.9 : 0.2;
}
