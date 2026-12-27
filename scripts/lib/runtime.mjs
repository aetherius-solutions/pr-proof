// Some Node versions (seen on 23.1) can deadlock: the Maglev compiler thread waits
// for the main thread to collect garbage while the main thread waits for it.
// Indexing a project triggers this often, so Maglev is switched off here.
import v8 from 'node:v8'
v8.setFlagsFromString('--no-maglev')
