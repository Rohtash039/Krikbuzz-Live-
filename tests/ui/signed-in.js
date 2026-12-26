// Most tests sign in over the API to save time, then open the site. The app ends a sign-in left
// from before the site was closed, so the tab is told it has been open all along.
export async function keptSignedIn(page) {
  await page.addInitScript(() => {
    try { sessionStorage.setItem('krik-open', '1'); } catch { /* a blank page has no storage */ }
  });
  return page.request;
}
