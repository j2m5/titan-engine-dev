import { ChangeEvent, ReactEventHandler, useEffect, useRef, useState } from 'react'
import { observer } from 'mobx-react-lite'
import TitanFlex from '@titanui/components/TitanFlex'
import TitanLabel from '@titanui/components/TitanLabel'
import TitanSlider from '@titanui/components/TitanSlider'
import TitanDivider from '@titanui/components/TitanDivider'
import TitanButton from '@titanui/components/TitanButton'
import TitanIconButton from '@titanui/components/TitanIconButton'
import AudioProgressBar from '@/ui/components/common/audio/AudioProgressBar'
import TrackList from '@/ui/components/common/audio/TrackList'
import {
  SkipBackIcon,
  PauseIcon,
  PlayIcon,
  SkipForwardIcon,
  ArrowsClockwiseIcon,
  SpeakerSimpleLowIcon,
  SpeakerSimpleHighIcon,
  PlusIcon
} from '@phosphor-icons/react'
import { ITrack } from '@/ui/types'
import { AudioPlayerProps } from '@/ui/types'
import { audioPlayerStore } from '@/ui/mobx/AudioPlayerStore'
import { notificationStore } from '@/ui/mobx/NotificationStore'
import { hasNextTrack, trackLabel } from '@/ui/components/common/audio/trackHelpers'

const startPlayback = (audio: HTMLAudioElement): void => {
  // Autoplay policies and interrupted requests can reject; media events own UI state.
  void audio.play().catch(() => {})
}

const AudioPlayer = observer((props: AudioPlayerProps) => {
  const { currentTrack, trackIndex, trackCount, onPlay, onNext, onPrev } = props

  const tracks: ITrack[] = audioPlayerStore.tracks

  const audioRef = useRef<HTMLAudioElement | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  const [duration, setDuration] = useState(0)
  const [currentProgress, setCurrentProgress] = useState(0)
  const [buffered, setBuffered] = useState(0)
  const [volume, setVolume] = useState(() => {
    let cachedVolume: string | null
    try {
      cachedVolume = sessionStorage.getItem('volume')
    } catch {
      // Even reading window.sessionStorage can be denied by the browser.
      cachedVolume = null
    }
    const parsedVolume: number = cachedVolume?.trim() ? Number(cachedVolume) : NaN

    return Number.isFinite(parsedVolume) ? Math.min(1, Math.max(0, parsedVolume)) : 0.1
  })
  const [isReady, setIsReady] = useState(false)
  const [isPlaying, setIsPlaying] = useState(false)
  const [loop, setLoop] = useState(false)
  const [shownTrackIndex, setShownTrackIndex] = useState(trackIndex)
  const trackSrc = currentTrack?.src
  const [shownTrackSrc, setShownTrackSrc] = useState(trackSrc)

  /**
   * Смена трека: плеер больше не пересоздаётся целиком (key живёт на <audio>),
   * поэтому повтор и громкость переживают переключение, а прогресс нового
   * трека сбрасывается здесь. Правка состояния в рендере — штатный приём React
   * на смену пропса (тот же, что в TitanToast): кадра со старым прогрессом нет.
   */
  if (trackIndex !== shownTrackIndex || trackSrc !== shownTrackSrc) {
    setShownTrackIndex(trackIndex)
    setShownTrackSrc(trackSrc)
    setDuration(0)
    setCurrentProgress(0)
    setBuffered(0)
    setIsReady(false)
    // Прежний <audio> снимается без события pause до обработчиков React —
    // состояние «играет» сбрасываем сами, новое придёт с onPlaying
    setIsPlaying(false)
  }

  useEffect(() => {
    const audio = audioRef.current
    if (!audio) return

    audio.pause()

    const timeout = setTimeout(() => {
      startPlayback(audio)
    }, 50)

    return (): void => {
      clearTimeout(timeout)
      audio.pause()
    }
  }, [trackIndex, trackSrc])

  const handlePlay = (index: number): void => {
    onPlay(index)
  }

  const handleNext = (): void => {
    onNext()
  }

  // Конец трека: дальше по списку, а на последнем — стоп на нём же, а не уход
  // за конец списка в «Select a track» с выключенными кнопками
  const handleEnded = (): void => {
    if (hasNextTrack(trackIndex, trackCount)) onNext()
  }

  const handlePrev = (): void => {
    onPrev()
  }

  const handleLoop = (): void => {
    if (loop) {
      setLoop(false)
    } else {
      setLoop(true)
    }
  }

  const togglePlayPause = (): void => {
    if (isPlaying) {
      audioRef.current?.pause()
    } else {
      if (audioRef.current) startPlayback(audioRef.current)
    }
  }

  const handleBufferProgress: ReactEventHandler<HTMLAudioElement> = (event): void => {
    const audio = event.currentTarget
    const dur: number = audio.duration
    if (dur > 0) {
      for (let i: number = 0; i < audio.buffered.length; i++) {
        if (audio.buffered.start(audio.buffered.length - 1 - i) < audio.currentTime) {
          const bufferedLength = audio.buffered.end(audio.buffered.length - 1 - i)
          setBuffered(bufferedLength)
          break
        }
      }
    }
  }

  const handleVolumeChange = (value: number): void => {
    if (!audioRef.current) return

    audioRef.current.volume = value
    setVolume(value)
    try {
      sessionStorage.setItem('volume', `${value}`)
    } catch {
      // The player still owns the current volume if storage is blocked or full.
    }
  }

  const handleAddTrack = async (event: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const files: FileList | null = event.target.files
    const allowedTypes: string[] = ['audio/mpeg', 'audio/wav', 'audio/ogg']
    if (files?.length) {
      const file: File = files[0]

      if (!allowedTypes.includes(file.type)) {
        notificationStore.dispatch({ type: 'error', message: 'Unsupported file type (Supports MP3, WAV, OGG)' })

        return
      }

      const title: string = file.name
      const src: string = URL.createObjectURL(file)

      const newTrack: { title: string; src: string } = { title, src }

      await audioPlayerStore.add(newTrack)
    }
  }

  const handleClickAdd = (): void => {
    if (fileRef.current) {
      fileRef.current.click()
    }
  }

  return (
    <div style={{ width: '500px', maxWidth: '100%' }}>
      <TitanFlex justify="center" width="100%" style={{ margin: '10px 0' }}>
        {currentTrack && (
          // src прямо на элементе, без <source type="audio/mpeg">: формат браузер
          // определяет по содержимому — OGG и WAV не выдаются за MP3 (Firefox по
          // чужому type отказывался играть)
          <audio
            key={currentTrack.src}
            src={currentTrack.src}
            ref={audioRef}
            preload="metadata"
            loop={loop}
            onDurationChange={(event) => setDuration(event.currentTarget.duration)}
            onPlaying={() => setIsPlaying(true)}
            onPause={() => setIsPlaying(false)}
            onEnded={handleEnded}
            onCanPlay={(event) => {
              event.currentTarget.volume = volume
              setIsReady(true)
            }}
            onTimeUpdate={(event) => {
              setCurrentProgress(event.currentTarget.currentTime)
              handleBufferProgress(event)
            }}
            onProgress={handleBufferProgress}
            onVolumeChange={(event) => setVolume(event.currentTarget.volume)}
          >
            Your browser does not support the audio element
          </audio>
        )}
      </TitanFlex>
      <TitanFlex justify="center" width="100%" style={{ margin: '0 0 30px', textAlign: 'center' }}>
        <TitanLabel>{currentTrack ? trackLabel(currentTrack) : 'Select a track'}</TitanLabel>
      </TitanFlex>
      <TitanFlex justify="center" align="center" width="100%" style={{ gap: '10px' }}>
        <AudioProgressBar
          duration={duration}
          currentProgress={currentProgress}
          buffered={buffered}
          onProgressChanged={(event: number): void => {
            if (!audioRef.current) return

            audioRef.current.currentTime = event

            setCurrentProgress(event)
          }}
        />
      </TitanFlex>
      <TitanFlex justify="center" width="100%" style={{ margin: '10px 0 0' }}>
        <TitanIconButton title="Previous track" disabled={!isReady || trackIndex === 0} onClick={handlePrev}>
          <SkipBackIcon size={20} />
        </TitanIconButton>
        <TitanIconButton title={isPlaying ? 'Pause' : 'Play'} disabled={!isReady} onClick={togglePlayPause}>
          {isPlaying ? <PauseIcon size={20} /> : <PlayIcon size={20} />}
        </TitanIconButton>
        <TitanIconButton title="Next track" disabled={!isReady || trackIndex === trackCount - 1} onClick={handleNext}>
          <SkipForwardIcon size={20} />
        </TitanIconButton>
        <TitanIconButton title="Repeat" disabled={!isReady || trackIndex === -1} onClick={handleLoop}>
          <ArrowsClockwiseIcon color={loop ? '#f0f0f0' : '#888888'} size={20} />
        </TitanIconButton>
      </TitanFlex>
      <TitanFlex justify="center" align="center" width="100%" style={{ margin: '0 0 10px' }}>
        <TitanIconButton title="Mute" onClick={() => handleVolumeChange(0)}>
          <SpeakerSimpleLowIcon size={20} />
        </TitanIconButton>
        <TitanSlider
          value={volume}
          step={0.01}
          min={0}
          max={1}
          style={{ width: '150px' }}
          onChange={(event: ChangeEvent<HTMLInputElement>) => handleVolumeChange(event.target.valueAsNumber)}
        />
        <TitanIconButton title="Full volume" onClick={() => handleVolumeChange(1)}>
          <SpeakerSimpleHighIcon size={20} />
        </TitanIconButton>
      </TitanFlex>
      <TitanDivider />
      <TitanFlex>
        <TrackList
          data={tracks}
          isPlaying={isPlaying}
          currentTrackIndex={trackIndex}
          onPlay={handlePlay}
          onTogglePlaying={togglePlayPause}
        />
      </TitanFlex>
      <TitanDivider />
      <TitanFlex justify="center" width="100%">
        <input
          ref={fileRef}
          type="file"
          accept="audio/mpeg,audio/wav,audio/ogg"
          style={{ display: 'none' }}
          onChange={(event: ChangeEvent<HTMLInputElement>) => handleAddTrack(event)}
        />
        <TitanButton onClick={handleClickAdd}>
          <PlusIcon size={20} /> Add a track
        </TitanButton>
      </TitanFlex>
    </div>
  )
})

export default AudioPlayer
