// Only recognized, read-only requests produce a live User Security report.
const account = /\b(?:customers?|users?|accounts?)\b/i;
const ipField = /\b(?:ips?|ipv[46]|network|connections?)\b/i;
const ipAddress = /\b(?:ips?|ipv[46]|internet protocol|network addresses?)\b/i;
const statistics = /\b(?:analytics|analystics|analys[ei]s|analy[sz](?:e|ing)|insights?|stats|statistics|breakdown|summary|summari[sz]e|overview|coverage|how many|what percentage|count|distinct|unique|shared|sharing|share (?:an?|the same) ip)\b/i;
const statsFollowUp = /^(?:and |what about )?(?:(?:give me |show me )?(?:(?:the|their|those) )?(?:statistics|stats|analytics|coverage|breakdown)|how many (?:of (?:them|those|these) )?(?:are |were )?(?:shared|unique|missing))\s*[?.!]*$/i;
const locationField = /\b(?:locations?|coordinates?|gps|geolocation|where (?:are|is))\b/i;
const email = /[\w.+-]+@[\w.-]+\.[a-z]{2,}/i;
const cohorts = /\b(?:blocked|banned|deletion)\b/i;
const sources = ['User Security'];
const numberWords = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const clarify = { answer: 'Which customer records should I check? Ask for all customers, a number of customers, the deletion queue, or a customer’s email address.', sources };

function group(text: string) {
  const query = text.match(email)?.[0] ?? text.match(/["“]([^"”]{1,100})["”]/)?.[1];
  const groupText = query ? text.replace(query, '') : text;
  const count = groupText.toLowerCase().match(/\b(\d+|zero|one|two|three|four|five|six|seven|eight|nine|ten)\s+(?:(?:blocked|banned)\s+)?(?:customers?|users?|accounts?)\b/);
  const limit = count && (numberWords.includes(count[1]) ? numberWords.indexOf(count[1]) : Number(count[1]));
  const scope = /\bdeletion\b/i.test(groupText) ? 'deletions' : /\b(?:blocked|banned)\b/i.test(groupText) ? 'blocked' : 'customers';
  return { scope, ...(query && { query }), ...(limit != null && { limit }) };
}

export function networkReportReply(question: string, history: { question: string; answer?: string }[], securityContext = false) {
  const text = question.trim().replace(/\s+/g, ' ');
  let index = history.length - 1;
  while (index > 0 && statsFollowUp.test(history[index].question.trim()) &&
      history[index].answer?.startsWith('Public IP coverage for ')) index--;
  const last = history[index];
  const previousIps = ipAddress.test(last?.question ?? '') || last?.answer?.startsWith('Public IP coverage for ');
  const implicitIps = previousIps && statsFollowUp.test(text);
  const analytics = (ipAddress.test(text) || implicitIps) && statistics.test(text);
  const panelGroup = analytics && (/\buser security\b/i.test(text) || securityContext || implicitIps ||
    /^(?:(?:show|give) me )?(?:public )?ip(?: address)? (?:analytics|stats|statistics|summary|coverage)[?.!]*$/i.test(text));
  const ip = ipField.test(text) || ipAddress.test(text) || implicitIps, location = locationField.test(text);
  if ((!ip && !location) || /\b(?:how (?:do|can|to)|why|configure|enable|disable|explain|delete|ban|unban|remove|export|send|store|track)\b/i.test(text)) return;
  const lastQuestion = last?.question ?? '';
  const prior = account.test(lastQuestion) || email.test(lastQuestion) || cohorts.test(lastQuestion) ? lastQuestion :
    last?.answer?.match(/\b\d+\s+(?:customer accounts|customers|users)\b/i)?.[0] ?? '';
  const referring = implicitIps || /\b(?:their|they|them|those|these|his|her|same)\b/i.test(text) ||
    /^(?:(?:and|show|check|list|the|me|what about)\s+)*(?:ip details|ips|ip addresses|locations?|location data)[?.!]*$/i.test(text);
  const target = group(text);
  if (!target.query && !account.test(text) && !panelGroup && !cohorts.test(text) && !(referring && (account.test(prior) || email.test(prior) || cohorts.test(prior)))) return;
  if (/\b(?:paying|paid|premium|subscribed|online|offline|inactive|unblocked|unbanned|android|ios|vpn)\b/i.test(text) && !target.query) return clarify;
  const explicitGroup = /\b(?:customers|users|accounts)\b/i.test(text);
  const inherit = referring && !!prior && !target.query && target.limit === undefined && !cohorts.test(text) && !explicitGroup;
  const selection = inherit ? group(prior) : target;
  if (!selection.query && selection.limit === undefined && !cohorts.test(inherit ? prior : text) && !explicitGroup && !panelGroup && !(inherit && /\b(?:customers|users|accounts)\b/i.test(prior))) return clarify;
  // An unrecognized qualifier must not broaden a request to every customer.
  const qualifier = (inherit ? prior : text).match(/\b(?:customers|users|accounts)\s+(?:from|in|with|who|whose|named|called)\s+(.+)/i);
  if (!selection.query && qualifier && !/^(?:the )?(?:user security|(?:active )?deletion (?:queue|requests)|admin panel)\b/i.test(qualifier[1]) &&
    !(analytics && /^(?:(?:have|share|are missing) )?(?:(?:a|an|the|same|shared|recorded|public|unique|missing) )*ips?(?: addresses?)?[?.!]*$/i.test(qualifier[1]))) return clarify;
  if (selection.limit !== undefined && (!Number.isSafeInteger(selection.limit) || selection.limit < 1)) return clarify;
  if (analytics && !location) {
    if (/\b(?:today|yesterday|last (?:week|month|year)|since|between|during|country|city|isp|subnet|per day|trend|website|domain)\b/i.test(text)) {
      return { answer: 'The IP summary covers current customer records. I can report coverage, address families, distinct addresses, and addresses shared by accounts. Which customer group should I summarize?', sources };
    }
    return { analytics: selection };
  }
  return {
    answer: 'Here are the latest reported details from User Security.',
    sources: selection.scope === 'deletions' ? [...sources, 'Deletion requests'] : sources,
    networkReport: { ...selection, ip, location },
  };
}
