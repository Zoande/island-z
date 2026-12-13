import {createHash} from 'node:crypto';
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {CLASSIC_GENERATOR_VERSION,GENERATOR_VERSION,parseWorldConfig,type WorldConfig,type WorldDescriptor} from '../shared/config';

export function worldKey(config:WorldConfig) {
  return createHash('sha256').update(JSON.stringify([config.seed,config.islandSizeMeters,config.generatorVersion??GENERATOR_VERSION])).digest('hex').slice(0,24);
}

/** Resolve once before starting workers or advertising the world to clients.
 * An existing journal pins its terrain, trees, water and world-space edits.
 * A version explicitly named by the host always uses its own save namespace. */
export function resolveWorld(raw:unknown,directory?:string):Readonly<WorldDescriptor> {
  const config=parseWorldConfig(raw);
  if(config.generatorVersion===undefined&&directory){
    for(const generatorVersion of [GENERATOR_VERSION,CLASSIC_GENERATOR_VERSION] as const){
      const key=worldKey({...config,generatorVersion});
      if(existsSync(join(directory,key+'.world-head.json'))||existsSync(join(directory,key+'.world-0.bin'))){
        return Object.freeze({...config,generatorVersion});
      }
    }
  }
  return Object.freeze({...config,generatorVersion:config.generatorVersion??GENERATOR_VERSION});
}
