'use strict'
const { contextBridge, ipcRenderer } = require('electron')
contextBridge.exposeInMainWorld('electron', {
  ipcRenderer: { invoke: (channel, ...args) => ipcRenderer.invoke(channel, ...args) }
})
contextBridge.exposeInMainWorld('api', {
  on(channel, callback) {
    const listener = (_event, ...args) => callback(...args)
    ipcRenderer.on(channel, listener)
    return listener
  },
  removeListener(channel, listener) {
    ipcRenderer.removeListener(channel, listener)
  }
})
