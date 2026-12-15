'use client'

import React, { useCallback, useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import ShareAppLink from '@/components/ShareAppLink'
import { StabilityGate, TranslationCache, frameDifference } from '@/lib/camera-translate'

const LANGS = [
  { code: 'ko', name: '한국어', bcp: 'ko-KR' },
  { code: 'en', name: 'English', bcp: 'en-US' },
  { code: 'ja', name: '日本語', bcp: 'ja-JP' },
  { code: 'zh', name: '中文', bcp: 'zh-CN' },
  { code: 'es', name: 'Español', bcp: 'es-ES' },
  { code: 'fr', name: 'Français', bcp: 'fr-FR' },
  { code: 'de', name: 'Deutsch', bcp: 'de-DE' },
  { code: 'ru', name: 'Русский', bcp: 'ru-RU' },
  { code: 'pt', name: 'Português', bcp: 'pt-PT' },
  { code: 'it', name: 'Italiano', bcp: 'it-IT' }
]

interface Block {
  original: string
  translated: string
  box: { x: number; y: number; w: number; h: number }
}

type SR = {
  lang: string; continuous: boolean; interimResults: boolean
  onresult: ((e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null
  onend: (() => void) | null
  onerror: ((e: { error: string }) => void) | null
  start(): void; stop(): void
}

function defaultTarget(): string {
  const l = (typeof navigator !== 'undefined' ? navigator.language : 'en').slice(0, 2)
  return LANGS.some(x => x.code === l) ? l : 'en'
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onloadend = () => resolve(String(r.result).split(',')[1] ?? '')
    r.onerror = reject
    r.readAsDataURL(blob)
  })
}

export default function TranslatePage() {
  const { user, loading } = useAuth()
  const router = useRouter()
  const videoRef = useRef<HTMLVideoElement>(null)
  const smallRef = useRef<HTMLCanvasElement | null>(null)
  const prevRef = useRef<Uint8ClampedArray | null>(null)
  const gateRef = useRef(new StabilityGate(0.04, 1000))
  const speechCache = useRef(new TranslationCache())
  const busyRef = useRef(false)
  const targetRef = useRef('en')
  const listeningRef = useRef(false)
  const recogRef = useRef<SR | null>(null)

  const [target, setTarget] = useState('en')
  const [sourceLang, setSourceLang] = useState('en-US')
  const [aspect, setAspect] = useState(4 / 3)
  const [blocks, setBlocks] = useState<Block[]>([])
  const [captions, setCaptions] = useState<{ original: string; translated: string }[]>([])
  const [listening, setListening] = useState(false)
  const [notice, setNotice] = useState('')
  const [cameraReady, setCameraReady] = useState(false)

  useEffect(() => {
    const t = defaultTarget()
    setTarget(t)
    targetRef.current = t
  }, [])
  useEffect(() => { targetRef.current = target; setBlocks([]) }, [target])

  useEffect(() => {
    if (!loading && !user) router.push('/login')
  }, [user, loading, router])

  const authHeaders = useCallback(async () => {
    const { data } = await supabase.auth.getSession()
    return { 'Content-Type': 'application/json', Authorization: `Bearer ${data.session?.access_token ?? ''}` }
  }, [])

  const translateText = useCallback(async (text: string): Promise<string> => {
    const key = `${targetRef.current}|${text}`
    const hit = speechCache.current.get(key)
    if (hit) return hit
    const res = await fetch('/api/translate-text', {
      method: 'POST', headers: await authHeaders(), body: JSON.stringify({ text, target: targetRef.current })
    })
    if (!res.ok) throw new Error('translate failed')
    const { translated } = await res.json()
    speechCache.current.set(key, translated)
    return translated
  }, [authHeaders])

  // 카메라 시작
  useEffect(() => {
    if (!user) return
    let stream: MediaStream | null = null
    let cancelled = false
    if (!navigator.mediaDevices?.getUserMedia) {
      setNotice('이 주소에서는 카메라를 쓸 수 없어요. HTTPS 주소로 접속해 주세요.')
      return
    }
    navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false })
      .then(s => {
        if (cancelled) { s.getTracks().forEach(t => t.stop()); return }
        stream = s
        const v = videoRef.current
        if (v) {
          v.srcObject = s
          v.onloadedmetadata = () => {
            if (v.videoWidth && v.videoHeight) setAspect(v.videoWidth / v.videoHeight)
            setCameraReady(true)
          }
          void v.play().catch(() => {})
        }
      })
      .catch(() => setNotice('카메라 권한이 필요해요. 브라우저 설정에서 카메라를 허용해 주세요.'))
    return () => { cancelled = true; stream?.getTracks().forEach(t => t.stop()) }
  }, [user])

  // 1초마다 프레임 확인 → 안정되면 한 번만 서버로 전송
  useEffect(() => {
    if (!cameraReady) return
    const timer = setInterval(async () => {
      const v = videoRef.current
      if (!v || !v.videoWidth) return
      const small = smallRef.current ?? (smallRef.current = document.createElement('canvas'))
      small.width = 64; small.height = 48
      const sctx = small.getContext('2d', { willReadFrequently: true })
      if (!sctx) return
      sctx.drawImage(v, 0, 0, 64, 48)
      const cur = sctx.getImageData(0, 0, 64, 48).data
      const diff = prevRef.current ? frameDifference(prevRef.current, cur) : 1
      prevRef.current = new Uint8ClampedArray(cur)
      if (diff > 0.15) setBlocks([])
      if (!gateRef.current.push(diff, Date.now()) || busyRef.current) return

      busyRef.current = true
      try {
        const scale = Math.min(1, 1024 / v.videoWidth)
        const c = document.createElement('canvas')
        c.width = Math.round(v.videoWidth * scale)
        c.height = Math.round(v.videoHeight * scale)
        c.getContext('2d')?.drawImage(v, 0, 0, c.width, c.height)
        const image = c.toDataURL('image/jpeg', 0.7).split(',')[1]
        const res = await fetch('/api/translate-frame', {
          method: 'POST', headers: await authHeaders(), body: JSON.stringify({ image, target: targetRef.current })
        })
        if (!res.ok) throw new Error(String(res.status))
        const data = await res.json()
        setBlocks(data.blocks ?? [])
        setNotice('')
      } catch {
        setNotice('번역 서버에 연결하지 못했어요. 잠시 후 다시 시도할게요.')
      } finally {
        busyRef.current = false
      }
    }, 1000)
    return () => clearInterval(timer)
  }, [cameraReady, authHeaders])

  const addCaption = useCallback(async (original: string) => {
    try {
      const translated = await translateText(original)
      setCaptions(c => [...c.slice(-2), { original, translated }])
    } catch {
      setNotice('음성 번역에 실패했어요.')
    }
  }, [translateText])

  const stopListening = useCallback(() => {
    listeningRef.current = false
    setListening(false)
    recogRef.current?.stop()
    recogRef.current = null
  }, [])

  const startListening = useCallback(async () => {
    setNotice('')
    listeningRef.current = true
    setListening(true)
    const w = window as unknown as { SpeechRecognition?: new () => SR; webkitSpeechRecognition?: new () => SR }
    const Ctor = w.SpeechRecognition || w.webkitSpeechRecognition
    if (Ctor) {
      const r = new Ctor()
      r.lang = sourceLang; r.continuous = true; r.interimResults = false
      r.onresult = e => {
        for (let i = e.resultIndex; i < e.results.length; i++) {
          if (e.results[i].isFinal) {
            const t = e.results[i][0].transcript.trim()
            if (t) void addCaption(t)
          }
        }
      }
      r.onerror = e => {
        if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
          setNotice('마이크 권한이 필요해요. 브라우저 설정에서 마이크를 허용해 주세요.')
          stopListening()
        }
      }
      r.onend = () => { if (listeningRef.current) { try { r.start() } catch { /* 이미 시작됨 */ } } }
      recogRef.current = r
      r.start()
      return
    }
    // 브라우저 음성 인식이 없으면 5초씩 녹음해 서버로 보낸다
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined' ||
        !MediaRecorder.isTypeSupported('audio/webm;codecs=opus')) {
      setNotice('이 브라우저는 음성 번역을 지원하지 않아요. Chrome이나 Safari를 사용해 주세요.')
      stopListening()
      return
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      const loop = () => {
        if (!listeningRef.current) { stream.getTracks().forEach(t => t.stop()); return }
        const rec = new MediaRecorder(stream, { mimeType: 'audio/webm;codecs=opus' })
        const parts: Blob[] = []
        rec.ondataavailable = e => parts.push(e.data)
        rec.onstop = async () => {
          if (parts.length) {
            try {
              const audio = await blobToBase64(new Blob(parts, { type: 'audio/webm' }))
              const res = await fetch('/api/transcribe', {
                method: 'POST', headers: await authHeaders(),
                body: JSON.stringify({ audio, lang: sourceLang, target: targetRef.current })
              })
              if (res.ok) {
                const d = await res.json()
                if (d.original) setCaptions(c => [...c.slice(-2), { original: d.original, translated: d.translated }])
              }
            } catch { setNotice('음성 번역에 실패했어요.') }
          }
          loop()
        }
        rec.start()
        setTimeout(() => { if (rec.state === 'recording') rec.stop() }, 5000)
      }
      loop()
    } catch {
      setNotice('마이크 권한이 필요해요. 브라우저 설정에서 마이크를 허용해 주세요.')
      stopListening()
    }
  }, [sourceLang, addCaption, authHeaders, stopListening])

  useEffect(() => () => { listeningRef.current = false; recogRef.current?.stop() }, [])

  if (loading || !user) {
    return <div className="min-h-screen flex items-center justify-center text-gray-500">불러오는 중...</div>
  }

  return (
    <div className="min-h-screen bg-black text-white flex flex-col">
      <div className="p-3 flex flex-wrap gap-2 items-center bg-gray-900">
        <label className="text-sm">번역 언어
          <select value={target} onChange={e => setTarget(e.target.value)} className="ml-2 bg-gray-800 rounded px-2 py-1">
            {LANGS.map(l => <option key={l.code} value={l.code}>{l.name}</option>)}
          </select>
        </label>
        <label className="text-sm">듣는 언어
          <select value={sourceLang} disabled={listening} onChange={e => setSourceLang(e.target.value)} className="ml-2 bg-gray-800 rounded px-2 py-1">
            {LANGS.map(l => <option key={l.bcp} value={l.bcp}>{l.name}</option>)}
          </select>
        </label>
        <ShareAppLink className="px-3 py-2 rounded-full bg-gray-700 text-sm" />
        <button
          onClick={() => (listening ? stopListening() : void startListening())}
          className={`px-4 py-2 rounded-full text-sm font-medium ${listening ? 'bg-red-600' : 'bg-purple-600'}`}
        >
          {listening ? '음성 번역 끄기' : '음성 번역 켜기'}
        </button>
      </div>

      {notice && <div className="bg-yellow-600 text-black text-sm px-3 py-2">{notice}</div>}

      <div className="relative w-full max-w-3xl mx-auto" style={{ aspectRatio: aspect }}>
        <video ref={videoRef} playsInline muted className="absolute inset-0 w-full h-full" />
        {blocks.map((b, i) => (
          <div
            key={i}
            className="absolute bg-black/75 text-white text-xs sm:text-sm leading-tight overflow-hidden rounded px-1"
            style={{ left: `${b.box.x * 100}%`, top: `${b.box.y * 100}%`, minWidth: `${b.box.w * 100}%`, minHeight: `${b.box.h * 100}%` }}
          >
            {b.translated}
          </div>
        ))}
      </div>

      <div className="p-3 space-y-2 max-w-3xl mx-auto w-full">
        {captions.map((c, i) => (
          <div key={i} className="bg-gray-800 rounded p-2">
            <div className="text-xs text-gray-400">{c.original}</div>
            <div className="text-base">{c.translated}</div>
          </div>
        ))}
      </div>
    </div>
  )
}
