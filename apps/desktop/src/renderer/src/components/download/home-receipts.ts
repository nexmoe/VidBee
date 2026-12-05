import {
  Clapperboard,
  FileCog,
  FileText,
  ListChecks,
  Minimize2,
  Music2,
  Network,
  Scissors
} from 'lucide-react'

export const HOME_RECEIPTS = [
  {
    id: 'download',
    kind: 'download',
    label: 'download.downloadVideo',
    icon: Clapperboard,
    submit: 'download.downloadBtn'
  },
  {
    id: 'transcribe',
    kind: 'transcript',
    label: 'transcript.transcribe',
    icon: FileText
  },
  {
    id: 'overview',
    kind: 'transcript',
    label: 'download.summarize',
    icon: ListChecks
  },
  {
    id: 'create-mindmap',
    kind: 'transcript',
    label: 'download.mindmap',
    icon: Network
  },
  {
    id: 'extract-audio',
    kind: 'media',
    label: 'download.mediaReceipts.extractAudio',
    icon: Music2
  },
  {
    id: 'trim',
    kind: 'media',
    label: 'download.mediaReceipts.trim',
    icon: Scissors
  },
  {
    id: 'convert',
    kind: 'media',
    label: 'download.mediaReceipts.convert',
    icon: FileCog
  },
  {
    id: 'compress-video',
    kind: 'media',
    label: 'download.mediaReceipts.compressVideo',
    icon: Minimize2
  }
] as const

export type HomeReceipt = (typeof HOME_RECEIPTS)[number]
export type HomeReceiptId = HomeReceipt['id']
export type HomeMediaReceiptId = Extract<HomeReceipt, { kind: 'media' }>['id']

/** Resolve a receipt from persisted selection or a tab event. */
export function findHomeReceipt(id: string | null): HomeReceipt | undefined {
  return HOME_RECEIPTS.find((receipt) => receipt.id === id)
}
