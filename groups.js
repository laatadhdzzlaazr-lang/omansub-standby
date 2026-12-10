    function escapeHtml(s){
      return String(s==null?"":s).replace(/[&<>\"']/g,function(c){
        return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c];
      });
    }
    /** Price digits, or null when the product has no price — never invent 0
     * (same rule as the storefront card in store.js). */
    function amountText(p){
      if(p && p.money && typeof p.money.amount==="number") return String(p.money.amount);
      if(p && p.money) return null; // server says: no price
      const cents = p && typeof p.priceCents==="number" ? p.priceCents : null;
      if(cents===null || !Number.isFinite(cents) || cents<0) return null;
      return String(Math.round(((cents/100)*0.3845)*1000)/1000);
    }
    function priceText(p){
      if(p && p.money && typeof p.money.formatted==="string") return p.money.formatted;
      const a = amountText(p);
      return a===null ? "استفسار" : a + " ريال عماني";
    }
    /** Availability wording, mirroring store.js stockState: an on-request
     * product is checked on request, a truly out-of-stock one is out, and
     * an unknown one says so instead of guessing. */
    function stockText(p){
      if(p && p.fulfillmentMode==="on_request") return "التحقق عند الطلب";
      if(p && p.inStock===false) return "غير متوفر";
      if(p && p.unlimited===true) return "متوفر";
      if(p && typeof p.stock==="number" && p.stock>0) return "متوفر";
      if(p && p.stock===0 && p.inStock===true) return "متوفر";
      if(p && p.inStock===true) return "متوفر";
      return "التحقق من التوفر";
    }
    var id=new URLSearchParams(location.search).get("id");
    if(!id) document.getElementById("group-name").textContent="معرف غير صالح";
    else fetch("/api/groups/"+encodeURIComponent(id)).then(function(r){
      if(r.status===404){ document.getElementById("group-name").textContent="غير موجودة"; return null; }
      if(!r.ok) throw new Error("group "+r.status);
      return r.json();
    }).then(function(j){
      if(!j) return;
      var g=j.group;
      if(!g){ document.getElementById("group-name").textContent="غير موجودة"; return; }
      document.getElementById("group-name").textContent=g.name;
      document.getElementById("group-desc").textContent=g.description||"";
      var el=document.getElementById("subs");
      var list=g.products||[];
      if(!list.length){ el.innerHTML="<p>لا توجد اشتراكات في هذه المجموعة</p>"; return; }
      el.innerHTML=list.map(function(p){
        // The detail payload carries no supplierSource (deleted server-side)
        // and no top-level duration (it lives in the product name only, and
        // subscriptions[] is empty in every public payload) — both used to
        // render "—" for every product. Availability follows the same rule
        // as the main storefront: the supplier's inStock flag is
        // authoritative, so a manual/on-request row with stock 0 (or null)
        // still reads "متوفر" instead of a false "نفذ".
        return "<div class=\"group-sub-card\">"
          +"<h3>"+escapeHtml(p.name)+"</h3>"
          +"<p class=\"text-muted\">السعر: "+escapeHtml(priceText(p))+"</p>"
          +"<p>التوفر: "+escapeHtml(stockText(p))+"</p>"
          +"<a href=\"/product.html?id="+encodeURIComponent(p.id)+"\" class=\"group-sub-card__cta\">عرض التفاصيل</a>"
          +"</div>";
      }).join("");
    }).catch(function(){ document.getElementById("group-name").textContent="تعذّر تحميل المجموعة"; });
