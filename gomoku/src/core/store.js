/* ================================================================
   状态层 Store：轻量订阅式状态管理
   ================================================================ */
const Store = {
  _state: {},
  _subscribers: {},
  _scoped: 0,
  
  set(path, value){
    const parts = path.split(".");
    let obj = this._state;
    for(let i = 0; i < parts.length - 1; i++){
      if(!obj[parts[i]]) obj[parts[i]] = {};
      obj = obj[parts[i]];
    }
    const key = parts[parts.length - 1];
    const old = obj[key];
    obj[key] = value;
    if(old !== value){
      this._notify(path, value, old);
    }
    return this;
  },
  
  get(path){
    if(!path) return this._state;
    const parts = path.split(".");
    let obj = this._state;
    for(let i = 0; i < parts.length; i++){
      if(!obj) return undefined;
      obj = obj[parts[i]];
    }
    return obj;
  },
  
  on(path, cb){
    if(!this._subscribers[path]) this._subscribers[path] = [];
    this._subscribers[path].push(cb);
    return () => this.off(path, cb);
  },
  
  off(path, cb){
    const subs = this._subscribers[path];
    if(!subs) return;
    const idx = subs.indexOf(cb);
    if(idx >= 0) subs.splice(idx, 1);
  },
  
  _notify(path, value, old){
    const subs = this._subscribers[path];
    if(!subs) return;
    subs.forEach(cb => {
      try{ cb(value, old); }catch(e){ console.error("Store subscriber error:", e); }
    });
  },
  
  /* 竞态防护：递增 scope ID，旧作用域的回调被丢弃 */
  runScoped(fn){
    const id = ++this._scoped;
    const isCurrent = () => id === this._scoped;
    return fn(isCurrent);
  },
  
  /* 批量更新：合并多次 set 为一次 notify */
  batch(updates){
    const batched = [];
    Object.keys(updates).forEach(path => {
      batched.push([path, this.get(path), updates[path]]);
      this._state = this._batchSet(this._state, path, updates[path]);
    });
    batched.forEach(([path, val, old]) => this._notify(path, val, old));
    return this;
  },
  
  _batchSet(state, path, value){
    const parts = path.split(".");
    const newState = {...state};
    let obj = newState;
    for(let i = 0; i < parts.length - 1; i++){
      obj[parts[i]] = {...(obj[parts[i]] || {})};
      obj = obj[parts[i]];
    }
    obj[parts[parts.length - 1]] = value;
    return newState;
  }
};

/* 全局应用状态：Game 状态的统一入口 */
const AppStore = {
  difficulty: "easy",
  aiStyle: "balanced",
  mode: "ai",
  playerColor: 1,
  forbid: false,
  timeLimit: 0,
  handicap: 0,
  engName: "rapfi",
  started: false,
  over: false,
  
  init(){
    Store.set("difficulty", this.difficulty);
    Store.set("aiStyle", this.aiStyle);
    Store.set("mode", this.mode);
    Store.set("playerColor", this.playerColor);
    Store.set("forbid", this.forbid);
    Store.set("timeLimit", this.timeLimit);
    Store.set("handicap", this.handicap);
    Store.set("engName", this.engName);
  },
  
  setDifficulty(v){ this.difficulty = v; Store.set("difficulty", v); },
  setStyle(v){ this.aiStyle = v; Store.set("aiStyle", v); },
  setMode(v){ this.mode = v; Store.set("mode", v); },
  setPlayerColor(v){ this.playerColor = v; Store.set("playerColor", v); },
  setForbid(v){ this.forbid = v; Store.set("forbid", v); },
  setTimeLimit(v){ this.timeLimit = v; Store.set("timeLimit", v); },
  setHandicap(v){ this.handicap = v; Store.set("handicap", v); },
  setEngName(v){ this.engName = v; Store.set("engName", v); },
};