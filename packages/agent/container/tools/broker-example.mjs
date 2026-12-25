export async function lookupViaHost(input, context) {
  const record = await context.callHostCapability('catalog.read', { itemId: input.itemId });
  return { record };
}

export async function readTwice(input, context) {
  const first = await context.callHostCapability('catalog.read', { itemId: input.itemId });
  let secondDenied = false;
  try {
    await context.callHostCapability('catalog.read', { itemId: input.itemId });
  } catch {
    secondDenied = true;
  }
  return { first, secondDenied };
}
