// Start the app when the hosting runtime loads this entry file.
import('./server.mjs')
 .then(({start}) => start())
 .catch(error => {
  console.error('Unable to start Euro Nurture School:', error.code || error.message)
  process.exitCode = 1
 })
