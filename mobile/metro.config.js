// The mobile app reuses the desktop app's tested editing core (app/shared) as "@core/*".
const { getDefaultConfig } = require('expo/metro-config');
const path = require('path');

const config = getDefaultConfig(__dirname);
const core = path.resolve(__dirname, '../app/shared');
config.watchFolders = [core];
const upstream = config.resolver.resolveRequest;
config.resolver.resolveRequest = (ctx, name, platform) => {
  const target = name.startsWith('@core/') ? path.join(core, name.slice('@core/'.length)) : name;
  return (upstream ?? ctx.resolveRequest)(ctx, target, platform);
};
module.exports = config;
