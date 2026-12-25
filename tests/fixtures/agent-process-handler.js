export async function echo(input) {
  return { value: input.value, processId: String(process.pid) };
}
export async function wait(input) {
  await new Promise(resolve => setTimeout(resolve, input.delayMs));
  return { waited: true };
}

export async function largeOutput(input) {
  return { value: 'x'.repeat(input.size) };
}
