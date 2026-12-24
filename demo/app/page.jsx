'use client'
import { useState } from 'react'
import { Comments } from 'next-waline'

export default function Page() {
  const [locale, setLocale] = useState('en')
  return (
    <main>
      <header>
        <p>NEXT WALINE &nbsp; / &nbsp; LOCAL DEMO</p>
        <button type="button" onClick={() => setLocale(locale === 'en' ? 'zh-CN' : 'en')}>
          {locale === 'en' ? '简体中文' : 'English'}
        </button>
      </header>
      <h1>{locale === 'en' ? 'A conversation in the margins' : '页边的对话'}</h1>
      <p>
        {locale === 'en'
          ? 'Try a reply with guest@example.test. This demo uses a temporary in-memory discussion. Use fictional details only.'
          : '用 guest@example.test 试试回复。这里的评论只保存在临时内存中，请使用虚构信息。'}
      </p>
      <Comments discussionId="notes" locale={locale} />
    </main>
  )
}
