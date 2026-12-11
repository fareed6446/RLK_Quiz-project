// Save each changed written answer against the latest server revision before submit.
export async function persistWrittenDrafts(attempt, drafts, request) {
  let current = attempt
  for (const item of current.items) {
    if (item.type === 'MCQ' || !Object.hasOwn(drafts, item.id) || drafts[item.id] === (item.answer || '')) continue
    await request(`/practice/${current.id}/answers`, 'PATCH', { itemId: item.id, text: drafts[item.id], revision: current.revision })
    current = await request(`/practice/${current.id}`)
  }
  return current
}
