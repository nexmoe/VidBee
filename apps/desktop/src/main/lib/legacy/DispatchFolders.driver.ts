import type { Executor, TaskInput } from '@vidbee/task-queue-legacy'
import * as MutableHashMap from 'effect/MutableHashMap'
import * as Option from 'effect/Option'

type Context = Parameters<Executor['run']>[0]
interface Dispatched {
  readonly folder: string
  readonly template: string | undefined
}

interface SequentialNumbers {
  /** The next number of each folder. */
  readonly numbers: {
    readonly get: (folder: string) => number | undefined
    readonly set: (folder: string, next: number) => unknown
  }
  readonly reserve: (folder: string) => number
}
let sequential: SequentialNumbers | undefined
/** Reserve numbers where the starts reserve theirs, so that no two downloads get the same name. */
export const shareSequentialNumbers = (shared: SequentialNumbers) => {
  sequential = shared
}

/**
 * Names the party that a start belongs to. A symbol, because options from the renderer or an agent
 * must not be able to set it.
 */
export const startedFor = Symbol('party of a start')

const GENERATED = /^\d+\.%\(ext\)s$/
const savedIn = (input: TaskInput) => {
  const folder = input.options?.customDownloadPath
  return typeof folder === 'string' ? folder : undefined
}

/** A generated number is free only in the folder that it was reserved in. Reserve one for another. */
const templateFor = (input: TaskInput, folder: string): string | undefined => {
  const template = input.options?.customFilenameTemplate
  const reservedIn = input.options?.numberedIn ?? savedIn(input)
  if (typeof template !== 'string' || !GENERATED.test(template) || folder === reservedIn) {
    return
  }
  return sequential && `${sequential.reserve(folder)}.%(ext)s`
}

/** Number a new download in the folder that it will be saved in, and give back its former number. */
export const numberForFolder = (input: TaskInput, routed: TaskInput): TaskInput => {
  const folder = savedIn(routed)
  const template = folder === undefined ? undefined : templateFor(input, folder)
  if (template === undefined) {
    return input
  }
  const before = savedIn(input)
  const unused = Number.parseInt(String(input.options?.customFilenameTemplate), 10)
  if (before !== undefined && sequential?.numbers.get(before) === unused + 1) {
    sequential.numbers.set(before, unused)
  }
  return {
    ...input,
    options: { ...input.options, customFilenameTemplate: template, numberedIn: folder }
  }
}

const dispatched = MutableHashMap.empty<string, readonly Dispatched[]>()
const placesOf = (taskId: string) =>
  Option.getOrElse(MutableHashMap.get(dispatched, taskId), (): readonly Dispatched[] => [])

/** The folders other than the present one that a task ran in since the app started. */
export const formerFolders = (task: { readonly id: string }, present: string) =>
  placesOf(task.id).flatMap(({ folder }) => (folder === present ? [] : [folder]))

/** Note the folder of one run. A retry in the same folder keeps its file name. */
export const noteDispatch = (context: Context, routed: Context): Context => {
  const folder = savedIn(routed.input)
  if (folder === undefined) {
    return routed
  }
  const places = placesOf(context.taskId)
  const known = places.find((place) => place.folder === folder)
  const template = known ? known.template : templateFor(context.input, folder)
  if (!known) {
    MutableHashMap.set(dispatched, context.taskId, [...places, { folder, template }])
  }
  return template === undefined
    ? routed
    : {
        ...routed,
        input: {
          ...routed.input,
          options: { ...routed.input.options, customFilenameTemplate: template }
        }
      }
}
