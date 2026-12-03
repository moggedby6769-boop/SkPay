import { useEffect, useState } from "react";
import { Shield, Zap, Globe2, ChevronRight, UserRound, CircleHelp, LockKeyhole, Check, Signal, Menu } from "lucide-react";

declare global { interface Window { Telegram?: { WebApp?: { ready: () => void; expand: () => void; colorScheme?: string; initData?: string } } } }

const regions = [
  { id: "de", name: "Германия", city: "Франкфурт", flag: "🇩🇪", tag: "Европа" },
  { id: "nl", name: "Нидерланды", city: "Амстердам", flag: "🇳🇱", tag: "Европа" },
  { id: "fi", name: "Финляндия", city: "Хельсинки", flag: "🇫🇮", tag: "Европа" },
  { id: "us", name: "США", city: "Нью-Йорк", flag: "🇺🇸", tag: "Америка" }
];

export default function App() {
  const [selected, setSelected] = useState("de");
  const [tab, setTab] = useState("home");
  const [notice, setNotice] = useState(false);

  useEffect(() => {
    window.Telegram?.WebApp?.ready();
    window.Telegram?.WebApp?.expand();
  }, []);

  const region = regions.find(item => item.id === selected)!;

  return <main className="app-shell">
    <header className="topbar">
      <div className="brand"><div className="brand-mark"><Shield size={21}/><span/></div><div><b>Sk VPN</b><small>PRIVATE CONNECTION</small></div></div>
      <button className="icon-button" aria-label="Профиль" onClick={() => setTab("profile")}><UserRound size={19}/></button>
    </header>

    {tab === "home" ? <>
      <section className="welcome">
        <div className="live-pill"><span/> TELEGRAM MINI APP</div>
        <h1>Твой интернет.<br/><em>Твои правила.</em></h1>
        <p>Простой доступ к прокси для Telegram — в одном удобном месте.</p>
      </section>

      <section className="connect-card">
        <div className="card-top"><span className="muted-label">ТЕКУЩИЙ СЕРВЕР</span><span className="setup-state"><i/> НАСТРОЙКА</span></div>
        <div className="selected-server"><span className="flag">{region.flag}</span><div><b>{region.name}</b><small>{region.city} · {region.tag}</small></div><button className="change" onClick={() => setTab("servers")}>Изменить <ChevronRight size={15}/></button></div>
        <div className="orb-wrap"><div className="orb-ring ring-one"/><div className="orb-ring ring-two"/><div className="orb"><Shield size={35}/></div></div>
        <div className="connection-copy"><b>Скоро подключение</b><span>Мы готовим серверную инфраструктуру</span></div>
        <button className="connect-button" onClick={() => setNotice(true)}><LockKeyhole size={17}/> Подключение скоро</button>
        <p className="secure-note"><LockKeyhole size={12}/> Реальное подключение пока не запущено</p>
      </section>

      <section className="section-head"><div><small>SK VPN</small><h2>Всё под контролем</h2></div><span className="tiny-chip">BETA</span></section>
      <div className="feature-grid">
        <div className="feature"><Globe2/><b>Локации</b><span>Выбор страны</span></div>
        <div className="feature"><Zap/><b>Быстрый доступ</b><span>Через Telegram</span></div>
        <div className="feature"><Shield/><b>Приватность</b><span>Защищённое соединение</span></div>
        <div className="feature"><Signal/><b>Статус</b><span>Мониторинг серверов</span></div>
      </div>
    </> : tab === "servers" ? <>
      <div className="page-heading"><small>ЛОКАЦИИ</small><h1>Выбери сервер</h1><p>Выбор страны сохранится в приложении.</p></div>
      <div className="server-list">{regions.map(item => <button key={item.id} className={selected === item.id ? "server-row chosen" : "server-row"} onClick={() => {setSelected(item.id);setTab("home");}}><span className="flag">{item.flag}</span><span className="server-name"><b>{item.name}</b><small>{item.city} · {item.tag}</small></span>{selected === item.id ? <span className="selected-check"><Check size={16}/></span> : <ChevronRight size={17}/>}</button>)}</div>
      <div className="info-box"><CircleHelp size={17}/><span>Список стран предварительный. Доступность серверов появится после запуска инфраструктуры.</span></div>
    </> : <>
      <div className="page-heading"><small>ТВОЙ АККАУНТ</small><h1>Профиль</h1><p>Управление Sk VPN внутри Telegram.</p></div>
      <div className="profile-card"><div className="avatar">S</div><div><b>Пользователь Telegram</b><small>Аккаунт будет привязан через Telegram</small></div></div>
      <div className="info-box"><Shield size={17}/><span>Мы подключим авторизацию Telegram после настройки проверки initData на сервере.</span></div>
    </>}

    <nav className="bottom-nav"><button className={tab==="home"?"active":""} onClick={()=>setTab("home")}><Shield/><span>Главная</span></button><button className={tab==="servers"?"active":""} onClick={()=>setTab("servers")}><Globe2/><span>Серверы</span></button><button className={tab==="profile"?"active":""} onClick={()=>setTab("profile")}><UserRound/><span>Профиль</span></button></nav>
    {notice && <div className="toast-backdrop" onClick={()=>setNotice(false)}><div className="toast-card" onClick={e=>e.stopPropagation()}><div className="toast-icon"><LockKeyhole/></div><h3>Скоро будет доступно</h3><p>Сейчас мы настраиваем серверы Sk VPN. Подключение появится после завершения тестирования.</p><button onClick={()=>setNotice(false)}>Понятно</button></div></div>}
  </main>;
}