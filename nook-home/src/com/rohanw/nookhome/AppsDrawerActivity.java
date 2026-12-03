package com.rohanw.nookhome;

import android.app.Activity;
import android.os.Bundle;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.widget.AdapterView;
import android.widget.BaseAdapter;
import android.widget.ListView;
import android.widget.TextView;
import android.widget.Toast;

import java.util.ArrayList;
import java.util.List;

/**
 * Drawer: Pinned section, then All apps.
 * Tap = launch. Long-press = pin/unpin.
 */
public class AppsDrawerActivity extends Activity {
    private static final int TYPE_SECTION = 0;
    private static final int TYPE_APP = 1;

    private PinStore pins;
    private final List rows = new ArrayList();
    private DrawerAdapter adapter;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_apps_drawer);
        pins = new PinStore(this);
        ListView list = (ListView) findViewById(R.id.list);
        adapter = new DrawerAdapter();
        list.setAdapter(adapter);
        findViewById(R.id.btn_close).setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) {
                finish();
            }
        });
        list.setOnItemClickListener(new AdapterView.OnItemClickListener() {
            public void onItemClick(AdapterView parent, View view, int position, long id) {
                Row row = (Row) rows.get(position);
                if (row.type != TYPE_APP || row.app == null) {
                    return;
                }
                try {
                    startActivity(row.app.launchIntent());
                } catch (Exception e) {
                    Toast.makeText(AppsDrawerActivity.this, R.string.launch_failed, Toast.LENGTH_SHORT).show();
                }
            }
        });
        list.setOnItemLongClickListener(new AdapterView.OnItemLongClickListener() {
            public boolean onItemLongClick(AdapterView parent, View view, int position, long id) {
                Row row = (Row) rows.get(position);
                if (row.type != TYPE_APP || row.app == null) {
                    return true;
                }
                boolean wasPinned = pins.isPinned(row.app.key());
                pins.toggle(row.app.key());
                Toast.makeText(
                        AppsDrawerActivity.this,
                        wasPinned ? R.string.unpin : R.string.pin,
                        Toast.LENGTH_SHORT).show();
                rebuild();
                return true;
            }
        });
    }

    @Override
    protected void onResume() {
        super.onResume();
        rebuild();
    }

    private void rebuild() {
        rows.clear();
        List all = AppCatalog.loadAll(this);
        List pinned = AppCatalog.resolvePins(all, pins.getPins());

        rows.add(Row.section(getString(R.string.pinned)));
        for (int i = 0; i < pinned.size(); i++) {
            rows.add(Row.app((AppEntry) pinned.get(i), true));
        }
        rows.add(Row.section(getString(R.string.all_apps)));
        for (int i = 0; i < all.size(); i++) {
            AppEntry e = (AppEntry) all.get(i);
            rows.add(Row.app(e, pins.isPinned(e.key())));
        }
        adapter.notifyDataSetChanged();
    }

    private static class Row {
        final int type;
        final String section;
        final AppEntry app;
        final boolean pinned;

        private Row(int type, String section, AppEntry app, boolean pinned) {
            this.type = type;
            this.section = section;
            this.app = app;
            this.pinned = pinned;
        }

        static Row section(String title) {
            return new Row(TYPE_SECTION, title, null, false);
        }

        static Row app(AppEntry app, boolean pinned) {
            return new Row(TYPE_APP, null, app, pinned);
        }
    }

    private class DrawerAdapter extends BaseAdapter {
        public int getCount() {
            return rows.size();
        }

        public Object getItem(int position) {
            return rows.get(position);
        }

        public long getItemId(int position) {
            return position;
        }

        public int getViewTypeCount() {
            return 2;
        }

        public int getItemViewType(int position) {
            return ((Row) rows.get(position)).type;
        }

        public boolean isEnabled(int position) {
            return ((Row) rows.get(position)).type == TYPE_APP;
        }

        public View getView(int position, View convertView, ViewGroup parent) {
            Row row = (Row) rows.get(position);
            LayoutInflater inf = getLayoutInflater();
            if (row.type == TYPE_SECTION) {
                if (convertView == null) {
                    convertView = inf.inflate(R.layout.row_section, parent, false);
                }
                ((TextView) convertView.findViewById(R.id.section)).setText(row.section);
                return convertView;
            }
            if (convertView == null) {
                convertView = inf.inflate(R.layout.row_app, parent, false);
            }
            TextView label = (TextView) convertView.findViewById(R.id.label);
            TextView badge = (TextView) convertView.findViewById(R.id.badge);
            label.setText(row.app.label);
            if (row.pinned) {
                badge.setVisibility(View.VISIBLE);
                badge.setText(R.string.pinned);
            } else {
                badge.setVisibility(View.GONE);
            }
            return convertView;
        }
    }
}
