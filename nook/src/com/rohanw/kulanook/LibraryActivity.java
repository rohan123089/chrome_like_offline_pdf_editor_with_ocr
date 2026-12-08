package com.rohanw.kulanook;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.DialogInterface;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.os.Bundle;
import android.view.View;
import android.view.ViewGroup;
import android.widget.AdapterView;
import android.widget.BaseAdapter;
import android.widget.Button;
import android.widget.ImageView;
import android.widget.ListView;
import android.widget.TextView;
import android.widget.Toast;

import java.io.File;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/** Library screen (launcher): Continue + Get new things + shelf. Sleep face is TRMNL. */
public class LibraryActivity extends Activity {
    public static final String EXTRA_ITEM_DIR = "itemDir";

    private ListView list;
    private TextView empty;
    private TextView continueDetail;
    private Button continueBtn;
    private Button sortBtn;
    private final List<BundleIndex.Item> items = new ArrayList<BundleIndex.Item>();
    private ItemAdapter adapter;
    private boolean sortRecent = true;
    private final Map<String, Bitmap> covers = new HashMap<String, Bitmap>();
    private int reloadGeneration;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_library);
        list = (ListView) findViewById(R.id.list);
        empty = (TextView) findViewById(R.id.empty);
        continueDetail = (TextView) findViewById(R.id.continue_detail);
        continueBtn = (Button) findViewById(R.id.btn_continue);
        sortBtn = (Button) findViewById(R.id.btn_sort);
        adapter = new ItemAdapter();
        list.setAdapter(adapter);
        list.setOnItemClickListener(new AdapterView.OnItemClickListener() {
            public void onItemClick(AdapterView<?> parent, View view, int position, long id) {
                openItem(items.get(position));
            }
        });
        list.setOnItemLongClickListener(new AdapterView.OnItemLongClickListener() {
            public boolean onItemLongClick(AdapterView<?> parent, View view, int position, long id) {
                confirmRemove(items.get(position));
                return true;
            }
        });
        continueBtn.setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) {
                BundleIndex.Item recent = BundleIndex.mostRecent(items);
                if (recent == null) {
                    Toast.makeText(LibraryActivity.this, R.string.no_continue, Toast.LENGTH_SHORT).show();
                    return;
                }
                openItem(recent);
            }
        });
        findViewById(R.id.btn_get_things).setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) {
                startActivity(new Intent(LibraryActivity.this, GetThingsActivity.class));
            }
        });
        sortBtn.setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) {
                sortRecent = !sortRecent;
                applySort();
                adapter.notifyDataSetChanged();
                sortBtn.setText(sortRecent ? R.string.sort_recent : R.string.sort_az);
            }
        });
    }

    @Override
    protected void onResume() {
        super.onResume();
        reload();
    }

    private void reload() {
        // Disk work (USB ingest, index parse, cover decode) stays off the UI thread.
        final int gen = ++reloadGeneration;
        new Thread(new Runnable() {
            public void run() {
                // When USB is unplugged, My Files is back — fold new USB copies into the
                // internal folder so the next plugged-in session still has them.
                KulaPaths.ingestMediaIntoInternal(LibraryActivity.this);
                File root = KulaPaths.libraryRoot(LibraryActivity.this);
                final List<BundleIndex.Item> loaded = BundleIndex.load(root);
                final Map<String, Bitmap> decoded = new HashMap<String, Bitmap>();
                for (int i = 0; i < loaded.size(); i++) {
                    File cf = KulaPaths.coverFile(loaded.get(i).dir);
                    Bitmap bmp = decodeCover(cf);
                    if (bmp != null) {
                        decoded.put(cf.getAbsolutePath(), bmp);
                    }
                }
                runOnUiThread(new Runnable() {
                    public void run() {
                        if (gen == reloadGeneration && !isFinishing()) {
                            covers.clear();
                            covers.putAll(decoded);
                            showItems(loaded);
                        }
                    }
                });
            }
        }).start();
    }

    private static Bitmap decodeCover(File f) {
        if (f == null || !f.isFile()) {
            return null;
        }
        try {
            BitmapFactory.Options bounds = new BitmapFactory.Options();
            bounds.inJustDecodeBounds = true;
            BitmapFactory.decodeFile(f.getAbsolutePath(), bounds);
            int sample = 1;
            while (bounds.outWidth / (sample * 2) >= 200) {
                sample *= 2;
            }
            BitmapFactory.Options o = new BitmapFactory.Options();
            o.inSampleSize = sample;
            return BitmapFactory.decodeFile(f.getAbsolutePath(), o);
        } catch (Throwable t) {
            return null;
        }
    }

    private void showItems(List<BundleIndex.Item> loaded) {
        items.clear();
        items.addAll(loaded);
        applySort();
        adapter.notifyDataSetChanged();
        boolean none = items.isEmpty();
        empty.setVisibility(none ? View.VISIBLE : View.GONE);
        list.setVisibility(none ? View.GONE : View.VISIBLE);
        if (none) {
            empty.setText(R.string.empty_library);
        }

        BundleIndex.Item recent = BundleIndex.mostRecent(items);
        if (recent != null) {
            continueBtn.setEnabled(true);
            continueBtn.setText(R.string.continue_reading);
            continueDetail.setVisibility(View.VISIBLE);
            continueDetail.setText(recent.title + "\n" + recent.progressLabel());
        } else {
            continueBtn.setEnabled(false);
            continueBtn.setText(R.string.continue_reading);
            continueDetail.setVisibility(View.GONE);
        }
        sortBtn.setText(sortRecent ? R.string.sort_recent : R.string.sort_az);
    }

    private void applySort() {
        if (sortRecent) {
            BundleIndex.sortByRecent(items);
        } else {
            BundleIndex.sortByTitle(items);
        }
    }

    private void openItem(BundleIndex.Item item) {
        if (item == null || item.dir == null) {
            return;
        }
        Intent intent = new Intent(this, ReaderActivity.class);
        intent.putExtra(EXTRA_ITEM_DIR, item.dir.getAbsolutePath());
        startActivity(intent);
    }

    private void confirmRemove(final BundleIndex.Item item) {
        if (item == null) {
            return;
        }
        String title = item.title != null ? item.title : "this item";
        new AlertDialog.Builder(this)
                .setTitle(R.string.remove_title)
                .setMessage(getString(R.string.remove_message, title))
                .setPositiveButton(R.string.remove_confirm, new DialogInterface.OnClickListener() {
                    public void onClick(DialogInterface dialog, int which) {
                        boolean ok = BundleIndex.removeItem(LibraryActivity.this, item);
                        if (ok) {
                            Toast.makeText(LibraryActivity.this, R.string.remove_done, Toast.LENGTH_SHORT).show();
                        } else {
                            Toast.makeText(LibraryActivity.this, R.string.remove_failed, Toast.LENGTH_SHORT).show();
                        }
                        reload();
                    }
                })
                .setNegativeButton(android.R.string.cancel, null)
                .show();
    }

    private final class ItemAdapter extends BaseAdapter {
        public int getCount() {
            return items.size();
        }

        public Object getItem(int position) {
            return items.get(position);
        }

        public long getItemId(int position) {
            return position;
        }

        public View getView(int position, View convertView, ViewGroup parent) {
            View row = convertView;
            if (row == null) {
                row = getLayoutInflater().inflate(R.layout.library_item, parent, false);
            }
            BundleIndex.Item item = items.get(position);
            TextView title = (TextView) row.findViewById(R.id.title);
            TextView progress = (TextView) row.findViewById(R.id.progress);
            ImageView cover = (ImageView) row.findViewById(R.id.cover);
            title.setText(item.title);
            progress.setText(item.progressLabel());
            File coverFile = KulaPaths.coverFile(item.dir);
            Bitmap bmp = covers.get(coverFile.getAbsolutePath());
            if (bmp != null) {
                cover.setImageBitmap(bmp);
                cover.setVisibility(View.VISIBLE);
            } else {
                cover.setImageBitmap(null);
                cover.setVisibility(View.GONE);
            }
            return row;
        }
    }
}
