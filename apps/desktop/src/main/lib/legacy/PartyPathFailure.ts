import { type FailureCode, PartyFailure } from '../../../shared/Parties.model'

const pathCodes = [
  'EACCES',
  'EEXIST',
  'EISDIR',
  'ELOOP',
  'ENAMETOOLONG',
  'ENOENT',
  'ENOSPC',
  'ENOTDIR',
  'EPERM',
  'EROFS'
]

/** Keep a Parties failure, report a bad path as `folder`, and everything else as `unavailable`. */
export function pathFailure(
  error: unknown,
  codes: Readonly<Record<string, FailureCode>> = {}
): PartyFailure {
  if (error instanceof PartyFailure) {
    return error
  }
  const code =
    typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string'
      ? error.code
      : ''
  return PartyFailure.make({
    code: codes[code] ?? (pathCodes.includes(code) ? 'folder' : 'unavailable')
  })
}
