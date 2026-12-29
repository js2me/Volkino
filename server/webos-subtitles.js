'use strict';
var URL=require('url');
function create(options) {
  options = options || {};
  var overlays=Object.create(null);
  var media = options.media || require('./webos-media').create(options);
  var call = media.call;
  function read(id) {
    return media.pipeline(id).then(function(state) {
      var args=state.args;
      var uri=URL.parse(String(args[0]||''),true), textKey=uri.pathname==='/stream'&&/^[a-f0-9]{40}$/i.test(uri.query.hash||'')&&/^\d+$/.test(String(uri.query.index))?String(uri.query.hash).toLowerCase()+':'+Number(uri.query.index):'';
      var textTracks=textKey&&options.textTracks?options.textTracks(textKey):[];
      var source=state.sourceInfo || {}, program=(source.programInfo || [])[0] || {};
      var tracks=(program.subtitleTrackInfo || []).map(function(track,index) {
        var language=String(track.language || '');
        if (language === '(null)' || language === 'und') language='';
        return {index:Number.isInteger(track.trackNum) && track.trackNum >= 0 ? track.trackNum : index,
          label:textTracks[index]&&textTracks[index].label||language||'Дорожка '+(index+1),language:language,renderable:!!(textTracks[index]&&textTracks[index].renderable)};
      });
      var overlay=overlays[id];
      return {mediaId:id,tracks:tracks,renderer:overlay?'app':'native',enabled:overlay?overlay.enabled:state.setSubtitleEnable && typeof state.setSubtitleEnable.enable === 'boolean' ? state.setSubtitleEnable.enable : null,
        selected:overlay?overlay.selected:state.selectTrack && state.selectTrack.type === 'text' ? state.selectTrack.index : null};
    });
  }
  function select(value, index) {
    if (!Number.isInteger(index) || index < -1) return Promise.reject(new Error('Некорректная дорожка субтитров'));
    return Promise.resolve().then(function(){return read(value);}).then(function(state) {
      if (index >= 0 && !state.tracks.some(function(t){return t.index === index;})) throw new Error('Дорожка субтитров недоступна');
      var custom=index>=0&&state.tracks.some(function(t){return t.index===index&&t.renderable;})||index<0&&state.renderer==='app';
      if(custom){return call('setSubtitleEnable',{mediaId:state.mediaId,enable:false}).then(function(){
        if(Object.keys(overlays).length>8)overlays=Object.create(null);
        overlays[state.mediaId]={enabled:index>=0,selected:index>=0?index:state.selected};
        return read(state.mediaId);
      });}
      delete overlays[state.mediaId];
      var select=index < 0 ? Promise.resolve() : call('selectTrack',{mediaId:state.mediaId,type:'text',index:index});
      return select.then(function(){return call('setSubtitleEnable',{mediaId:state.mediaId,enable:index>=0});}).then(function(){return read(state.mediaId);}).then(function(result) {
        if (result.enabled !== (index >= 0) || index >= 0 && result.selected !== index) throw new Error('LG не применил выбор субтитров');
        return result;
      });
    });
  }
  return {supported:media.supported,read:read,select:select};
}
module.exports={create:create};
