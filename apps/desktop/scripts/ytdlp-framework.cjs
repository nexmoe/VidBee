'use strict'
const { createHash } = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')

function digest(file) {
  return createHash('sha256').update(fs.readFileSync(file)).digest('hex')
}

/** Restore the standard framework links flattened by the official release zip. */
function normalizePythonFramework(bundleRoot) {
  const root = fs.realpathSync(bundleRoot)
  const framework = path.join(root, '_internal', 'Python.framework')
  const versions = fs
    .readdirSync(path.join(framework, 'Versions'))
    .filter((name) => /^\d+\.\d+$/.test(name))
  if (versions.length !== 1) {
    throw new Error('Require one canonical Python framework version')
  }
  const version = versions[0]
  const canonical = path.join(framework, 'Versions', version)
  const links = [
    [path.join(framework, 'Versions', 'Current'), version],
    [path.join(framework, 'Python'), 'Versions/Current/Python'],
    [path.join(framework, 'Resources'), 'Versions/Current/Resources'],
    [path.join(root, '_internal', 'Python'), 'Python.framework/Versions/Current/Python']
  ]
  // Never follow an unexpected incoming link while validating flattened duplicates.
  for (const [location, target] of links) {
    if (fs.lstatSync(location).isSymbolicLink() && fs.readlinkSync(location) !== target) {
      throw new Error('Unexpected Python framework link')
    }
    const inside = path.relative(root, fs.realpathSync(location))
    if (inside.startsWith('..') || path.isAbsolute(inside)) {
      throw new Error('Python framework link escapes the bundle')
    }
  }
  const python = digest(path.join(canonical, 'Python'))
  for (const file of ['Python', 'Versions/Current/Python']) {
    if (digest(path.join(framework, file)) !== python) {
      throw new Error('Flattened Python framework binaries differ')
    }
  }
  if (digest(path.join(root, '_internal', 'Python')) !== python) {
    throw new Error('Flattened Python runtime differs')
  }
  const resources = fs.readdirSync(path.join(canonical, 'Resources'))
  if (resources.length !== 1 || resources[0] !== 'Info.plist') {
    throw new Error('Unexpected Python framework resources')
  }
  for (const directory of ['Resources', 'Versions/Current/Resources']) {
    if (
      fs.readdirSync(path.join(framework, directory)).join() !== 'Info.plist' ||
      digest(path.join(framework, directory, 'Info.plist')) !==
        digest(path.join(canonical, 'Resources/Info.plist'))
    ) {
      throw new Error('Flattened Python framework resources differ')
    }
  }
  for (const [location, target] of links) {
    if (!fs.lstatSync(location).isSymbolicLink()) {
      fs.rmSync(location, { recursive: true })
      fs.symlinkSync(target, location)
    }
    const inside = path.relative(root, fs.realpathSync(location))
    if (inside.startsWith('..') || path.isAbsolute(inside)) {
      throw new Error('Generated Python framework link escapes the bundle')
    }
  }
  return framework
}

module.exports = { normalizePythonFramework }
