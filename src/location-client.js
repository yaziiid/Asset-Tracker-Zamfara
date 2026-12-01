export async function lookupLocations(
  user,
  addresses,
  signal,
  { bulk = false } = {},
) {
  const token = await user.getIdToken();
  const response = await fetch("/api/geocode", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(
      bulk || addresses.length !== 1
        ? { addresses }
        : { address: addresses[0] },
    ),
    signal,
  });
  let result;
  try {
    result = await response.json();
  } catch {
    throw new Error("The address service is unavailable. Try again later.");
  }
  if (!response.ok && ![422, 502, 503].includes(response.status))
    throw new Error(
      response.status === 429
        ? "Address lookup is busy. Wait one minute, then recheck the remaining rows."
        : result.error || "Address lookup failed.",
    );
  if (!response.ok)
    return addresses.map(() => ({
      error:
        result.error ||
        "Address lookup is unavailable. Review verified coordinates or retry later.",
    }));
  return bulk || addresses.length !== 1 ? result.results : [result];
}
