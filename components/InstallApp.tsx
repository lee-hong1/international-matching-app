'use client'

import React, { useEffect, useState } from 'react'
import ShareAppLink from './ShareAppLink'

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

// 휴대폰에 앱으로 설치하도록 안내하는 배너. 이미 설치됐거나 닫았으면 보이지 않는다.
export default function InstallApp() {
  const [deferred, setDeferred] = useState<BeforeInstallPromptEvent | null>(null)
  const [isIos, setIsIos] = useState(false)
  const [hidden, setHidden] = useState(true)

  useEffect(() => {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => {})
    }
    const standalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (navigator as unknown as { standalone?: boolean }).standalone === true
    if (standalone || localStorage.getItem('install-dismissed') === '1') return

    const ios = /iphone|ipad|ipod/i.test(navigator.userAgent)
    setIsIos(ios)
    if (ios) setHidden(false)

    const onPrompt = (e: Event) => {
      e.preventDefault()
      setDeferred(e as BeforeInstallPromptEvent)
      setHidden(false)
    }
    window.addEventListener('beforeinstallprompt', onPrompt)
    return () => window.removeEventListener('beforeinstallprompt', onPrompt)
  }, [])

  if (hidden) return null

  const dismiss = () => {
    localStorage.setItem('install-dismissed', '1')
    setHidden(true)
  }
  const install = async () => {
    if (!deferred) return
    await deferred.prompt()
    await deferred.userChoice
    setDeferred(null)
    setHidden(true)
  }

  return (
    <div className="fixed bottom-3 left-3 right-3 z-50 bg-purple-700 text-white rounded-xl p-3 shadow-lg flex items-center gap-3 text-sm">
      <div className="flex-1">
        {isIos && !deferred
          ? '앱처럼 쓰려면 Safari 하단의 공유 버튼 → "홈 화면에 추가"를 눌러 주세요.'
          : 'GlobalMatch를 휴대폰에 앱으로 설치할 수 있어요.'}
      </div>
      {deferred && (
        <button onClick={install} className="bg-white text-purple-700 font-medium rounded-full px-3 py-1">설치</button>
      )}
      <ShareAppLink className="bg-purple-900 rounded-full px-3 py-1" />
      <button onClick={dismiss} aria-label="닫기" className="px-2 text-lg leading-none">×</button>
    </div>
  )
}
