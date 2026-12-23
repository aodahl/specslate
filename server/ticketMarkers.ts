// Historical ticket bodies must still match their saved filing receipts byte for byte.
// Normalize only the marker lines used for lookups, never the persisted body.
export function ticketLines(body: string) {
  return body.replace(/^Autospec-(?=(?:Ref|Owns|Spec-Commit):)/gm, "Specslate-").split("\n");
}
