import { getDefaultConfig } from 'expo/metro-config';

const config = getDefaultConfig(import.meta.dirname);
// The ride server lives in this folder but never runs on a phone.
config.resolver.blockList = [config.resolver.blockList ?? [], /\/server\/.*/].flat();

export default config;
