import { cookies } from 'next/headers';
import { LANGUAGE_COOKIE, toLanguage, type Language } from './registry';
import { translate, type MessageKey } from './translate';

/** Language for this request: the saved cookie, else Arabic. Rendering per request keeps languages from mixing in caches. */
export async function requestLanguage(): Promise<Language> {
  return toLanguage((await cookies()).get(LANGUAGE_COOKIE)?.value);
}

/** Page <title> / description in the request language. */
export async function pageMetadata(title: MessageKey, description?: MessageKey) {
  const language = await requestLanguage();
  return { title: translate(language, title), ...(description ? { description: translate(language, description) } : {}) };
}
