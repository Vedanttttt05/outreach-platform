import { discoverCity, scoreCity, searchMapsIn } from '../actions.js';
import { api } from '../api.js';
import { emptyState, fmt, html, icon, loading, progressBar, toast, withBusy } from '../ui.js';

/** `maps`: maps are off for the usual search, so each city has its own button for them. */
function cityRows(cities, maps) {
  if (cities.length === 0) {
    return html`<tr><td colspan="8">${emptyState('mapPin', 'No cities yet', 'Add one above. Try “Bengaluru”, “Pune” or “Delhi”.')}</td></tr>`;
  }
  return cities.map(
    (c) => html`<tr>
      <td><a class="company-name" href="#/companies?city=${c.id}">${c.name}</a><div class="sub-line">${[c.state, c.country].filter(Boolean).join(', ')}</div></td>
      <td>${c.hasLimits ? html`<span class="pill conf-high" title="Official city limits from OpenStreetMap">official limits</span>` : html`<span class="pill" title="OSM only has a center point; companies are matched by their address">address-based</span>`}</td>
      <td><label class="switch" title="${c.active ? 'Included in discovery and scoring' : 'Skipped'}"><input type="checkbox" data-action="toggle" data-id="${c.id}" ${c.active ? 'checked' : ''}><span></span></label></td>
      <td class="num">${fmt.number(c.companies)}</td>
      <td class="num"><div class="cell-progress">${fmt.number(c.enriched)}${progressBar(c.enriched, c.companies, c.enriched >= c.companies ? 'good' : '')}</div></td>
      <td class="num"><strong>${fmt.number(c.qualified)}</strong></td>
      <td class="muted">${fmt.ago(c.lastDiscoveredAt)}</td>
      <td class="actions-cell"><div class="actions">
        <button class="btn btn-sm" data-action="discover" data-city="${c.name}" ${c.active ? '' : 'disabled'}>Discover</button>
        ${maps ? html`<button class="btn btn-sm btn-ghost" data-action="maps" data-city="${c.name}" ${c.active ? '' : 'disabled'} title="Searches the map listings here too, this once: many more companies, most of them agencies">With maps</button>` : ''}
        <button class="btn btn-sm" data-action="score" data-city="${c.name}" ${c.companies - c.enriched > 0 ? '' : 'disabled'}>Score</button>
        ${c.companies === 0 ? html`<button class="btn btn-sm btn-ghost btn-danger" data-action="remove" data-id="${c.id}" data-name="${c.name}">Remove</button>` : ''}
      </div></td>
    </tr>`,
  );
}

export async function render(root) {
  const targeting = await api.targeting();
  const mapsOff = targeting.available && !targeting.searchMaps;
  root.innerHTML = html`
    <div class="page-header">
      <div>
        <h1>Cities</h1>
        <p>Discovery searches around each active city. Satellite towns count as part of their city (Pimpri-Chinchwad for Pune, Secunderabad for Hyderabad...).${mapsOff ? ' Maps aren’t searched, since most of what they list are agencies. For a new city, “With maps” searches them once.' : ''}</p>
      </div>
    </div>

    <div class="card">
      <div class="card-head"><div><h2>Add a city</h2><p>Looked up in OpenStreetMap, so its official limits can bound the search.</p></div></div>
      <form class="inline-form" id="lookup-form">
        <input type="text" id="city-query" placeholder="e.g. Bengaluru, or Aurangabad, Maharashtra" autocomplete="off" required>
        <button class="btn btn-primary" type="submit">${icon('search')}Look up</button>
      </form>
      <div id="lookup-result"></div>
    </div>

    <div class="card flush">
      <div class="table-wrap">
        <table>
          <thead><tr><th>City</th><th>Area</th><th>Active</th><th class="num">Companies</th><th class="num">Scored</th><th class="num">Qualify</th><th>Last discovered</th><th></th></tr></thead>
          <tbody id="city-rows"><tr><td colspan="8">${loading()}</td></tr></tbody>
        </table>
      </div>
    </div>`.toString();

  const rows = root.querySelector('#city-rows');
  const refresh = async () => {
    rows.innerHTML = html`${cityRows(await api.cities(), mapsOff)}`.toString();
  };
  await refresh();

  const result = root.querySelector('#lookup-result');
  root.querySelector('#lookup-form').onsubmit = (event) => {
    event.preventDefault();
    const query = root.querySelector('#city-query').value.trim();
    const button = event.submitter;
    withBusy(button, async () => {
      const found = await api.lookupCity(query);
      result.innerHTML = html`
        <div class="lookup-result">
          <span class="label-icon tone-accent">${icon('mapPin')}</span>
          <div class="grow">
            <div class="company-name">${found.name}</div>
            <div class="sub-line">${found.displayName}</div>
            <div class="small" style="margin-top:4px">${found.hasLimits ? 'Official city limits available' : 'No official limits in OSM; matched by address'} · ~${found.sizeKm}</div>
          </div>
          <div class="actions">
            <button class="btn" data-action="cancel-add">Not this</button>
            <button class="btn btn-primary" data-action="confirm-add" data-query="${query}">${icon('plus')}Add ${found.name}</button>
          </div>
        </div>`.toString();
    });
  };

  root.onclick = (event) => {
    const button = event.target.closest('button[data-action]');
    if (!button) return;
    const { action, city, id, name, query } = button.dataset;
    withBusy(button, async () => {
      if (action === 'cancel-add') result.innerHTML = '';
      if (action === 'confirm-add') {
        const created = await api.addCity(query);
        toast(mapsOff ? `Added ${created.name}. Next: Discover, or “With maps” for a fuller first look.` : `Added ${created.name}. Next: Discover.`, 'success');
        result.innerHTML = '';
        root.querySelector('#city-query').value = '';
        await refresh();
      }
      if (action === 'discover') await discoverCity(city);
      if (action === 'maps') await searchMapsIn(city);
      if (action === 'score') await scoreCity(city);
      if (action === 'remove' && confirm(`Remove ${name}?`)) {
        await api.deleteCity(id);
        toast(`Removed ${name}`);
        await refresh();
      }
    });
  };

  root.onchange = (event) => {
    const input = event.target.closest('input[data-action="toggle"]');
    if (!input) return;
    withBusy(null, async () => {
      await api.updateCity(input.dataset.id, { active: input.checked });
      toast(input.checked ? 'City enabled' : 'City disabled');
      await refresh();
    });
  };
}
