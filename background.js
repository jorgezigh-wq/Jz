import { recall, keep } from './update.js';
const open = () => chrome.tabs.create({ url: 'index.html' });
chrome.action.onClicked.addListener(open);
// After the Update button restarted the app, open it again.
const reopen = async () => { if (await recall('reopen')) { await keep('reopen', false); open(); } };
chrome.runtime.onInstalled.addListener(() => {});
reopen();
