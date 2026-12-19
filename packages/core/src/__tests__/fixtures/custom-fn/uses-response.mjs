// default export: reads the second argument (PromptResponse)
export default function (content, response) {
  const passed = content === 'hello' && response.model === 'test-model' && response.finishReason === 'stop';
  return { passed, message: `model=${response.model} finish=${response.finishReason}` };
}
