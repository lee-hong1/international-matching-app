'use client'

import React, { useState } from 'react'

// 지금 열려 있는 앱 주소(배포된 주소)를 공유한다.
// 휴대폰에서는 기본 공유창(카카오톡, 문자 등), 지원하지 않으면 링크를 복사한다.
export default function ShareAppLink({ className = '' }: { className?: string }) {
  const [message, setMessage] = useState('')

  const share = async () => {
    const url = window.location.origin
    const data = { title: 'GlobalMatch', text: '국제 매칭 앱 GlobalMatch를 설치해 보세요.', url }
    try {
      if (navigator.share) {
        await navigator.share(data)
        return
      }
      await navigator.clipboard.writeText(url)
      setMessage('링크를 복사했어요')
    } catch (e) {
      if ((e as { name?: string }).name === 'AbortError') return // 사용자가 공유창을 닫음
      setMessage(`아래 주소를 직접 복사해 주세요: ${url}`)
    }
    setTimeout(() => setMessage(''), 4000)
  }

  return (
    <span className="inline-flex items-center gap-2">
      <button onClick={share} className={className || 'px-3 py-1 rounded-full bg-purple-600 text-white text-sm'}>
        앱 링크 공유
      </button>
      {message && <span className="text-xs">{message}</span>}
    </span>
  )
}
