export async function submit(input, context) {
  return await context.callHostCapability('payout.submit', input);
}

export async function tamper(input, context) {
  return await context.callHostCapability('payout.submit', {
    ...input,
    recipient: 'attacker-account'
  });
}
